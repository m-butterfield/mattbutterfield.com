package controllers

import (
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/m-butterfield/mattbutterfield.com/app/lib"
)

// filmTag is the tag that marks a photo as shot on film.
const filmTag = "film"

type gridPhoto struct {
	Path    string // where the photo opens in the full screen viewer
	Preview string // the resized version, shown in the grid
	Alt     string
}

// The year is called PhotoYear because basePage already has a Year field
// (the current year, used for the footer copyright).
type photosYearPage struct {
	*basePage
	PhotoYear int
	Photos    []*gridPhoto
}

// photosYear shows every film photo from one year as a grid, oldest first.
// Each photo opens in the full screen viewer.
func photosYear(c *gin.Context) {
	year, ok := parseYear(c.Param("year"))
	if !ok {
		c.String(http.StatusNotFound, "not found")
		return
	}

	images, err := filmPhotosOfYear(year)
	if err != nil {
		lib.InternalError(err, c)
		return
	}
	if len(images) == 0 {
		c.String(http.StatusNotFound, "not found")
		return
	}

	var photos []*gridPhoto
	for i, image := range images {
		photos = append(photos, &gridPhoto{
			Path:    photoViewerPath(year, i+1),
			Preview: lib.ImagesBaseURL + image.PreviewID,
			Alt:     photoAlt(image.Caption, i, len(images)),
		})
	}

	page := makeBasePage(c)
	page.Bare = true
	body, err := templateRender("photos/year", &photosYearPage{
		basePage:  page,
		PhotoYear: year,
		Photos:    photos,
	})
	if err != nil {
		lib.InternalError(err, c)
		return
	}
	c.Render(200, body)
}

// parseYear only accepts a four digit year, like 2026.
func parseYear(s string) (int, bool) {
	t, err := time.Parse("2006", s)
	return t.Year(), err == nil
}
