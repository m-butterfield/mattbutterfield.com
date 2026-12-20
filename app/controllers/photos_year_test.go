package controllers

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/m-butterfield/mattbutterfield.com/app/data"
	"github.com/m-butterfield/mattbutterfield.com/app/lib"
)

func TestPhotosYear(t *testing.T) {
	originalStore := ds
	t.Cleanup(func() { ds = originalStore })
	calls := 0
	ds = &testStore{
		getImagesByTagBetween: func(name string, start, end time.Time) ([]*data.Image, error) {
			calls++
			if name != "film" {
				t.Errorf("Unexpected tag: %s", name)
			}
			if expected := time.Date(2019, time.January, 1, 0, 0, 0, 0, time.UTC); !start.Equal(expected) {
				t.Errorf("Unexpected start: %s != %s", start, expected)
			}
			if expected := time.Date(2020, time.January, 1, 0, 0, 0, 0, time.UTC); !end.Equal(expected) {
				t.Errorf("Unexpected end: %s != %s", end, expected)
			}
			return []*data.Image{
				{ID: "jan.jpg", PreviewID: "jan_preview.jpg", Caption: "jan caption", CreatedAt: time.Date(2019, time.January, 3, 0, 0, 0, 0, time.UTC)},
				{ID: "mar.jpg", PreviewID: "mar_preview.jpg", CreatedAt: time.Date(2019, time.March, 9, 0, 0, 0, 0, time.UTC)},
				{ID: "dec.jpg", PreviewID: "dec_preview.jpg", CreatedAt: time.Date(2019, time.December, 31, 0, 0, 0, 0, time.UTC)},
			}, nil
		},
	}

	r := httptest.NewRequest(http.MethodGet, "/photos/2019", nil)
	w := httptest.NewRecorder()
	testRouter().ServeHTTP(w, r)

	if w.Code != http.StatusOK || calls != 1 {
		t.Fatalf("Unexpected response: status=%d query calls=%d", w.Code, calls)
	}
	body := w.Body.String()
	if !strings.Contains(body, "2019 film photos") {
		t.Error("Missing year heading")
	}
	last := -1
	for i, id := range []string{"jan", "mar", "dec"} {
		// The grid uses the resized preview, never the original.
		img := `<img src="` + lib.ImagesBaseURL + id + `_preview.jpg"`
		at := strings.Index(body, img)
		if at < 0 {
			t.Errorf("Missing grid photo: %s", id)
		}
		if at < last {
			t.Errorf("Grid photos must be oldest first: %s", id)
		}
		last = at
		// Each photo opens the full screen viewer, numbered from 1 in grid order,
		// and has an anchor so closing the viewer comes back to it.
		if link := fmt.Sprintf(`<a id="p%d" href="/photos/2019/%d">`, i, i+1); !strings.Contains(body, link) {
			t.Errorf("Photo must link to the viewer: %s", link)
		}
	}
	if strings.Contains(body, lib.ImagesBaseURL+"jan.jpg") {
		t.Error("The grid must not load original photos")
	}
	if strings.Count(body, `loading="lazy"`) != 3 {
		t.Error("Grid photos must only load as they scroll into view")
	}
	if !strings.Contains(body, `alt="jan caption"`) || !strings.Contains(body, `alt="Photo 2 of 3"`) {
		t.Error("Grid photos use their caption as alt text, or a numbered fallback")
	}
	if strings.Contains(body, `href="/photos/2019/03"`) || strings.Contains(body, "March") {
		t.Error("The year page must not link to month pages")
	}
	if !strings.Contains(body, `name="viewport"`) {
		t.Error("The grid needs a viewport tag so phones show it at full size")
	}
	if strings.Contains(body, "<script") {
		t.Error("The year page should not need javascript")
	}
	if strings.Contains(body, "<h3>mattbutterfield.com</h3>") || strings.Contains(body, `<a href="/heatmap">`) {
		t.Error("The year page must not show the site header")
	}
	if strings.Contains(body, `id="footer"`) {
		t.Error("The year page must not show the footer")
	}
	if !strings.Contains(body, `<body class="bare">`) {
		t.Error("The year page must be marked bare so the footer spacing is removed")
	}
}

func TestPhotosYearTrailingSlash(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/photos/2019/", nil)
	w := httptest.NewRecorder()
	testRouter().ServeHTTP(w, r)

	if w.Code != http.StatusMovedPermanently || w.Header().Get("Location") != "/photos/2019" {
		t.Errorf("Unexpected response: status=%d location=%s", w.Code, w.Header().Get("Location"))
	}
}

func TestPhotosYearEmpty(t *testing.T) {
	originalStore := ds
	t.Cleanup(func() { ds = originalStore })
	ds = &testStore{
		getImagesByTagBetween: func(string, time.Time, time.Time) ([]*data.Image, error) {
			return []*data.Image{}, nil
		},
	}

	r := httptest.NewRequest(http.MethodGet, "/photos/1999", nil)
	w := httptest.NewRecorder()
	testRouter().ServeHTTP(w, r)

	if w.Code != http.StatusNotFound {
		t.Errorf("Unexpected return code: %d", w.Code)
	}
}

func TestPhotosYearInvalidPaths(t *testing.T) {
	originalStore := ds
	t.Cleanup(func() { ds = originalStore })
	// The store has no query set, so reaching it would panic.
	ds = &testStore{}

	for _, path := range []string{
		"/photos/abcd",
		"/photos/202",
		"/photos/02019",
	} {
		t.Run(path, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, path, nil)
			w := httptest.NewRecorder()
			testRouter().ServeHTTP(w, r)

			if w.Code != http.StatusNotFound {
				t.Errorf("Unexpected return code: %d", w.Code)
			}
		})
	}
}
