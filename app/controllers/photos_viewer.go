package controllers

import (
	"fmt"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/m-butterfield/mattbutterfield.com/app/lib"
)

type viewerPhoto struct {
	Src     string // the original, full resolution file
	Preview string // the smaller version, shown while the original downloads
	Alt     string
}

type photosViewerPage struct {
	*basePage
	MonthPath  string // the month page, where the close button goes
	PathPrefix string // photo N of the month lives at PathPrefix + N
	Start      int    // index into Photos of the photo that was asked for
	Photos     []*viewerPhoto
}

// photosViewer is the full screen viewer for one month of film photos. It
// gets every photo of the month so it can swipe between them, and starts on
// photo number :number (counting from 1, in the same order as the month page).
func photosViewer(c *gin.Context) {
	year, yearOK := parseYear(c.Param("year"))
	month, monthOK := parseMonth(c.Param("month"))
	number, numberOK := parsePhotoNumber(c.Param("number"))
	if !yearOK || !monthOK || !numberOK {
		c.String(http.StatusNotFound, "not found")
		return
	}

	start := time.Date(year, month, 1, 0, 0, 0, 0, time.UTC)
	images, err := ds.GetImagesByTagBetween(filmTag, start, start.AddDate(0, 1, 0))
	if err != nil {
		lib.InternalError(err, c)
		return
	}
	if number > len(images) {
		c.String(http.StatusNotFound, "not found")
		return
	}

	var photos []*viewerPhoto
	for i, image := range images {
		alt := image.Caption
		if alt == "" {
			alt = fmt.Sprintf("Photo %d of %d", i+1, len(images))
		}
		photos = append(photos, &viewerPhoto{
			Src:     lib.ImagesBaseURL + image.ID,
			Preview: lib.ImagesBaseURL + image.PreviewID,
			Alt:     alt,
		})
	}

	page := makeBasePage(c)
	page.Bare = true
	body, err := templateRender("photos/viewer", &photosViewerPage{
		basePage:   page,
		MonthPath:  fmt.Sprintf("/photos/%d/%02d", year, int(month)),
		PathPrefix: fmt.Sprintf("/photos/%d/%02d/", year, int(month)),
		Start:      number - 1,
		Photos:     photos,
	})
	if err != nil {
		lib.InternalError(err, c)
		return
	}
	c.Render(200, body)
}

// photoViewerPath is where photo number n (from 1) of a month opens.
func photoViewerPath(year int, month time.Month, n int) string {
	return fmt.Sprintf("/photos/%d/%02d/%d", year, int(month), n)
}

// parsePhotoNumber only accepts a plain number from 1, like 7: no sign, no
// leading zeros.
func parsePhotoNumber(s string) (int, bool) {
	n, err := strconv.Atoi(s)
	if err != nil || n < 1 || strconv.Itoa(n) != s {
		return 0, false
	}
	return n, true
}
