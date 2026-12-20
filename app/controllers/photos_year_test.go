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
				{ID: "jan1.jpg", CreatedAt: time.Date(2019, time.January, 3, 0, 0, 0, 0, time.UTC)},
				{ID: "jan2.jpg", CreatedAt: time.Date(2019, time.January, 20, 0, 0, 0, 0, time.UTC)},
				{ID: "mar.jpg", CreatedAt: time.Date(2019, time.March, 9, 0, 0, 0, 0, time.UTC)},
				{ID: "dec.jpg", CreatedAt: time.Date(2019, time.December, 31, 0, 0, 0, 0, time.UTC)},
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
	for _, link := range []string{`href="/photos/2019/01"`, `href="/photos/2019/03"`, `href="/photos/2019/12"`} {
		if !strings.Contains(body, link) {
			t.Errorf("Missing month link: %s", link)
		}
	}
	if strings.Count(body, `href="/photos/2019/`) != 3 {
		t.Error("Months without photos must not be listed")
	}
	if strings.Index(body, "January") > strings.Index(body, "March") || strings.Index(body, "March") > strings.Index(body, "December") {
		t.Error("Months must be listed in calendar order")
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

func TestPhotosMonth(t *testing.T) {
	originalStore := ds
	t.Cleanup(func() { ds = originalStore })
	calls := 0
	ds = &testStore{
		getImagesByTagBetween: func(name string, start, end time.Time) ([]*data.Image, error) {
			calls++
			if name != "film" {
				t.Errorf("Unexpected tag: %s", name)
			}
			if expected := time.Date(2019, time.March, 1, 0, 0, 0, 0, time.UTC); !start.Equal(expected) {
				t.Errorf("Unexpected start: %s != %s", start, expected)
			}
			if expected := time.Date(2019, time.April, 1, 0, 0, 0, 0, time.UTC); !end.Equal(expected) {
				t.Errorf("Unexpected end: %s != %s", end, expected)
			}
			return []*data.Image{
				{
					ID:        "first.jpg",
					PreviewID: "first_preview.jpg",
					Caption:   "first caption",
					Location:  "first location",
					Film:      "Portra 400",
					Width:     100,
					Height:    100,
					CreatedAt: time.Date(2019, time.March, 2, 0, 0, 0, 0, time.UTC),
					Tags:      []data.Tag{{Name: "film"}},
				},
				{
					ID:        "second.jpg",
					PreviewID: "second_preview.jpg",
					Caption:   "second caption",
					Width:     100,
					Height:    100,
					CreatedAt: time.Date(2019, time.March, 30, 0, 0, 0, 0, time.UTC),
				},
			}, nil
		},
	}

	r := httptest.NewRequest(http.MethodGet, "/photos/2019/03", nil)
	w := httptest.NewRecorder()
	testRouter().ServeHTTP(w, r)

	if w.Code != http.StatusOK || calls != 1 {
		t.Fatalf("Unexpected response: status=%d query calls=%d", w.Code, calls)
	}
	body := w.Body.String()
	if !strings.Contains(body, "March 2019") {
		t.Error("Missing month heading")
	}
	if !strings.Contains(body, `href="/photos/2019"`) {
		t.Error("Missing link back to the year")
	}
	for i, id := range []string{"first", "second"} {
		if !strings.Contains(body, `src="`+lib.ImagesBaseURL+id+`_preview.jpg"`) {
			t.Errorf("Missing preview image: %s", id)
		}
		// Each photo opens the full screen viewer, numbered from 1 in page order.
		if link := fmt.Sprintf(`href="/photos/2019/03/%d"`, i+1); !strings.Contains(body, link) {
			t.Errorf("Photo must link to the viewer: %s", link)
		}
		// And has an anchor, so closing the viewer can come back to it.
		if anchor := fmt.Sprintf(`id="p%d"`, i); !strings.Contains(body, anchor) {
			t.Errorf("Missing photo anchor: %s", anchor)
		}
	}
	if strings.Index(body, "first caption") > strings.Index(body, "second caption") {
		t.Error("Photos must be shown oldest first")
	}
	for _, text := range []string{"first location", "Portra 400"} {
		if !strings.Contains(body, text) {
			t.Errorf("Missing photo detail: %s", text)
		}
	}
	if strings.Contains(body, "<script") {
		t.Error("The month page should not need javascript")
	}
	if strings.Contains(body, "<h3>mattbutterfield.com</h3>") || strings.Contains(body, `<a href="/heatmap">`) {
		t.Error("The month page must not show the site header")
	}
	if strings.Contains(body, `id="footer"`) {
		t.Error("The month page must not show the footer")
	}
	if !strings.Contains(body, `<body class="bare">`) {
		t.Error("The month page must be marked bare so the footer spacing is removed")
	}
}

func TestPhotosMonthEmpty(t *testing.T) {
	originalStore := ds
	t.Cleanup(func() { ds = originalStore })
	ds = &testStore{
		getImagesByTagBetween: func(string, time.Time, time.Time) ([]*data.Image, error) {
			return []*data.Image{}, nil
		},
	}

	r := httptest.NewRequest(http.MethodGet, "/photos/2019/02", nil)
	w := httptest.NewRecorder()
	testRouter().ServeHTTP(w, r)

	if w.Code != http.StatusNotFound {
		t.Errorf("Unexpected return code: %d", w.Code)
	}
}

func TestPhotosYearMonthInvalidPaths(t *testing.T) {
	originalStore := ds
	t.Cleanup(func() { ds = originalStore })
	// The store has no query set, so reaching it would panic.
	ds = &testStore{}

	for _, path := range []string{
		"/photos/abcd",
		"/photos/202",
		"/photos/02019",
		"/photos/2019/00",
		"/photos/2019/13",
		"/photos/2019/1",
		"/photos/2019/+1",
		"/photos/2019/jan",
		"/photos/abcd/01",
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
