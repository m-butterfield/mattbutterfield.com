package controllers

import (
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/m-butterfield/mattbutterfield.com/app/lib"
)

const filmTag = "film"

type gridPhoto struct {
	Path    string // where the photo opens in the full screen viewer
	Preview string // the resized version, shown in the grid
	Alt     string
}

// Not Year: basePage already has one, for the footer.
type photosYearPage struct {
	*basePage
	PhotoYear int
	Photos    []*gridPhoto
}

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

func parseYear(s string) (int, bool) {
	t, err := time.Parse("2006", s)
	return t.Year(), err == nil
}
