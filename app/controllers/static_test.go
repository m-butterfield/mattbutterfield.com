package controllers

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestStaticFilesAreRevalidated(t *testing.T) {
	for _, path := range []string{"/css/app.css", "/js/viewer.js"} {
		r := httptest.NewRequest(http.MethodGet, path, nil)
		w := httptest.NewRecorder()
		testRouter().ServeHTTP(w, r)

		if w.Code != http.StatusOK {
			t.Errorf("%s: unexpected return code: %d", path, w.Code)
		}
		if got := w.Header().Get("Cache-Control"); got != "no-cache" {
			t.Errorf("%s: unexpected Cache-Control: %q", path, got)
		}
	}
}
