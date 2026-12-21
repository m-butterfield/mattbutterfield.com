package controllers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/m-butterfield/mattbutterfield.com/app/data"
	"github.com/m-butterfield/mattbutterfield.com/app/lib"
)

func viewerTestImages() []*data.Image {
	return []*data.Image{
		{ID: "one.jpg", PreviewID: "one_preview.jpg", Caption: "first caption", Location: "Lake Huron", Camera: "Hasselblad", Film: "Portra 400", CreatedAt: time.Date(2019, time.March, 2, 0, 0, 0, 0, time.UTC)},
		{ID: "two.jpg", PreviewID: "two_preview.jpg", CreatedAt: time.Date(2019, time.March, 9, 0, 0, 0, 0, time.UTC)},
		{ID: "three.jpg", PreviewID: "three_preview.jpg", Caption: `a "quoted" <b>caption</b>`, CreatedAt: time.Date(2019, time.March, 30, 0, 0, 0, 0, time.UTC)},
	}
}

func TestPhotosViewer(t *testing.T) {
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
			return viewerTestImages(), nil
		},
	}

	r := httptest.NewRequest(http.MethodGet, "/photos/2019/2", nil)
	w := httptest.NewRecorder()
	testRouter().ServeHTTP(w, r)

	if w.Code != http.StatusOK || calls != 1 {
		t.Fatalf("Unexpected response: status=%d query calls=%d", w.Code, calls)
	}
	body := w.Body.String()
	if !strings.Contains(body, `data-start="1"`) {
		t.Error("Viewer must start on the photo that was asked for")
	}
	if !strings.Contains(body, `data-prefix="/photos/2019/"`) || !strings.Contains(body, `data-back="/photos/2019"`) {
		t.Error("Viewer must know its year page and photo path")
	}
	last := -1
	for _, id := range []string{"one", "two", "three"} {
		src := `data-src="` + lib.ImagesBaseURL + id + `.jpg"`
		if !strings.Contains(body, `data-page="`+makeImagePath(id+".jpg")+`"`) {
			t.Errorf("missing original page link for %s", id)
		}
		i := strings.Index(body, src)
		if i < 0 {
			t.Errorf("Missing photo: %s", id)
		}
		if i < last {
			t.Errorf("Photos must be in the same order as the year grid: %s", id)
		}
		last = i
	}
	if strings.Contains(body, "_preview.jpg") {
		t.Error("The viewer only loads originals; previews are for the grid")
	}
	if !strings.Contains(body, `data-alt="first caption"`) || !strings.Contains(body, `data-alt="Photo 2 of 3"`) {
		t.Error("Photos use their caption as alt text, or a numbered fallback")
	}
	if !strings.Contains(body, `data-alt="a &#34;quoted&#34; &lt;b&gt;caption&lt;/b&gt;"`) {
		t.Error("Captions must be escaped")
	}
	for _, detail := range []string{`<p class="info-caption">first caption</p>`, `<p><b>Date:</b> 2019/03/02</p>`, `<p><b>Location:</b> Lake Huron</p>`, `<p><b>Camera:</b> Hasselblad</p>`, `<p><b>Film:</b> Portra 400</p>`, `<p><b>Date:</b> 2019/03/09</p>`} {
		if !strings.Contains(body, detail) {
			t.Errorf("Missing photo detail: %s", detail)
		}
	}
	if strings.Contains(body, "Lens:") {
		t.Error("Details that aren't set must be left out")
	}
	if strings.Index(body, "first caption</p>") > strings.Index(body, "<p><b>Location:</b> Lake Huron</p>") || strings.Index(body, "<p><b>Location:</b> Lake Huron</p>") > strings.Index(body, "<p><b>Date:</b> 2019/03/02</p>") || strings.Index(body, "<p><b>Date:</b> 2019/03/02</p>") > strings.Index(body, "<p><b>Camera:</b> Hasselblad</p>") {
		t.Error("Details must be caption, location, date, then camera, lens and film")
	}
	if !strings.Contains(body, `id="info-toggle"`) {
		t.Error("Missing the button that shows photo details")
	}
	if !strings.Contains(body, `<script src="/js/viewer.js" defer></script>`) || !strings.Contains(body, `href="/css/viewer.css"`) {
		t.Error("Missing viewer script or styles")
	}
	if !strings.Contains(body, `name="viewport"`) {
		t.Error("The viewer needs a viewport tag so phones show it at full size")
	}
	if !strings.Contains(body, `<body class="bare">`) || strings.Contains(body, `id="footer"`) || strings.Contains(body, `<h3>mattbutterfield.com</h3>`) {
		t.Error("The viewer is a standalone page without the site header and footer")
	}
	if !strings.Contains(body, `<noscript><img class="no-js" src="`+lib.ImagesBaseURL+`two.jpg"`) {
		t.Error("Without javascript the requested photo should still be shown")
	}
}

func TestPhotosViewerOutOfRange(t *testing.T) {
	originalStore := ds
	t.Cleanup(func() { ds = originalStore })
	ds = &testStore{
		getImagesByTagBetween: func(string, time.Time, time.Time) ([]*data.Image, error) {
			return viewerTestImages(), nil
		},
	}

	for _, path := range []string{"/photos/2019/4", "/photos/2019/100"} {
		r := httptest.NewRequest(http.MethodGet, path, nil)
		w := httptest.NewRecorder()
		testRouter().ServeHTTP(w, r)
		if w.Code != http.StatusNotFound {
			t.Errorf("%s: unexpected return code: %d", path, w.Code)
		}
	}

	ds = &testStore{
		getImagesByTagBetween: func(string, time.Time, time.Time) ([]*data.Image, error) {
			return []*data.Image{}, nil
		},
	}
	r := httptest.NewRequest(http.MethodGet, "/photos/2019/1", nil)
	w := httptest.NewRecorder()
	testRouter().ServeHTTP(w, r)
	if w.Code != http.StatusNotFound {
		t.Errorf("Unexpected return code for an empty year: %d", w.Code)
	}
}

func TestPhotosViewerInvalidPaths(t *testing.T) {
	originalStore := ds
	t.Cleanup(func() { ds = originalStore })
	// Panics if the store is reached.
	ds = &testStore{}

	for _, path := range []string{
		"/photos/2019/0",
		"/photos/2019/-1",
		"/photos/2019/01",
		"/photos/2019/+1",
		"/photos/2019/abc",
		"/photos/2019/1.5",
		"/photos/2019/99999999999999999999",
		"/photos/abcd/1",
		"/photos/2019/03",
		"/photos/2019/03/1",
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

func TestParsePhotoNumber(t *testing.T) {
	for s, want := range map[string]int{"1": 1, "7": 7, "250": 250} {
		if got, ok := parsePhotoNumber(s); !ok || got != want {
			t.Errorf("parsePhotoNumber(%q) = %d, %v", s, got, ok)
		}
	}
	for _, s := range []string{"", "0", "-3", "007", "+2", " 2", "2 ", "1e3", "0x10"} {
		if _, ok := parsePhotoNumber(s); ok {
			t.Errorf("parsePhotoNumber(%q) should be rejected", s)
		}
	}
}
