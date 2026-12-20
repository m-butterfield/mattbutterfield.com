package controllers

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/m-butterfield/mattbutterfield.com/app/data"
	"github.com/m-butterfield/mattbutterfield.com/app/lib"
)

type viewerPhoto struct {
	Src     string // the original, full resolution file
	Preview string // the smaller version, shown while the original downloads
	Alt     string
	// Shown on request at the bottom of the photo, like on the photo pages.
	Caption  string
	Location string
	Date     string
	Gear     string // camera · lens · film, whichever are set
}

type photosViewerPage struct {
	*basePage
	BackPath   string // the year page, where the close button goes
	PathPrefix string // photo N of the year lives at PathPrefix + N
	Start      int    // index into Photos of the photo that was asked for
	Photos     []*viewerPhoto
}

// photosViewer is the full screen viewer for one year of film photos. It gets
// every photo of the year so it can swipe between them, and starts on photo
// number :number (counting from 1, in the same order as the year grid).
func photosViewer(c *gin.Context) {
	year, yearOK := parseYear(c.Param("year"))
	number, numberOK := parsePhotoNumber(c.Param("number"))
	if !yearOK || !numberOK {
		c.String(http.StatusNotFound, "not found")
		return
	}

	images, err := filmPhotosOfYear(year)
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
		var gear []string
		for _, s := range []string{image.Camera, image.Lens, image.Film} {
			if s != "" {
				gear = append(gear, s)
			}
		}
		photos = append(photos, &viewerPhoto{
			Src:      lib.ImagesBaseURL + image.ID,
			Preview:  lib.ImagesBaseURL + image.PreviewID,
			Alt:      photoAlt(image.Caption, i, len(images)),
			Caption:  image.Caption,
			Location: image.Location,
			Date:     image.CreatedAt.Format(dateDisplayLayout),
			Gear:     strings.Join(gear, " · "),
		})
	}

	page := makeBasePage(c)
	page.Bare = true
	body, err := templateRender("photos/viewer", &photosViewerPage{
		basePage:   page,
		BackPath:   fmt.Sprintf("/photos/%d", year),
		PathPrefix: fmt.Sprintf("/photos/%d/", year),
		Start:      number - 1,
		Photos:     photos,
	})
	if err != nil {
		lib.InternalError(err, c)
		return
	}
	c.Render(200, body)
}

// filmPhotosOfYear returns every film photo taken in year, oldest first.
func filmPhotosOfYear(year int) ([]*data.Image, error) {
	start := time.Date(year, time.January, 1, 0, 0, 0, 0, time.UTC)
	return ds.GetImagesByTagBetween(filmTag, start, start.AddDate(1, 0, 0))
}

// photoViewerPath is where photo number n (from 1) of a year opens.
func photoViewerPath(year int, n int) string {
	return fmt.Sprintf("/photos/%d/%d", year, n)
}

// photoAlt is a photo's caption, or "Photo 3 of 24" when it has none.
func photoAlt(caption string, i, count int) string {
	if caption != "" {
		return caption
	}
	return fmt.Sprintf("Photo %d of %d", i+1, count)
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
