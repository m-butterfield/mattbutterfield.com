package controllers

import (
	"fmt"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/m-butterfield/mattbutterfield.com/app/lib"
)

// filmTag is the tag that marks a photo as shot on film.
const filmTag = "film"

type monthLink struct {
	Name string
	Path string
}

// The year is called PhotoYear because basePage already has a Year field
// (the current year, used for the footer copyright).
type photosYearPage struct {
	*basePage
	PhotoYear int
	Months    []*monthLink
}

type photosMonthPage struct {
	*basePage
	PhotoYear  int
	MonthName  string
	ImagesInfo []*imageInfo
}

// photosYear lists the months of a year that have film photos.
func photosYear(c *gin.Context) {
	year, ok := parseYear(c.Param("year"))
	if !ok {
		c.String(http.StatusNotFound, "not found")
		return
	}

	start := time.Date(year, time.January, 1, 0, 0, 0, 0, time.UTC)
	images, err := ds.GetImagesByTagBetween(filmTag, start, start.AddDate(1, 0, 0))
	if err != nil {
		lib.InternalError(err, c)
		return
	}
	if len(images) == 0 {
		c.String(http.StatusNotFound, "not found")
		return
	}

	hasPhotos := make(map[time.Month]bool)
	for _, image := range images {
		hasPhotos[image.CreatedAt.UTC().Month()] = true
	}
	var months []*monthLink
	for month := time.January; month <= time.December; month++ {
		if hasPhotos[month] {
			months = append(months, &monthLink{
				Name: month.String(),
				Path: fmt.Sprintf("/photos/%d/%02d", year, int(month)),
			})
		}
	}

	page := makeBasePage(c)
	page.Bare = true
	body, err := templateRender("photos/year", &photosYearPage{
		basePage:  page,
		PhotoYear: year,
		Months:    months,
	})
	if err != nil {
		lib.InternalError(err, c)
		return
	}
	c.Render(200, body)
}

// photosMonth shows every film photo from one month, oldest first.
func photosMonth(c *gin.Context) {
	year, yearOK := parseYear(c.Param("year"))
	month, monthOK := parseMonth(c.Param("month"))
	if !yearOK || !monthOK {
		c.String(http.StatusNotFound, "not found")
		return
	}

	start := time.Date(year, month, 1, 0, 0, 0, 0, time.UTC)
	images, err := ds.GetImagesByTagBetween(filmTag, start, start.AddDate(0, 1, 0))
	if err != nil {
		lib.InternalError(err, c)
		return
	}
	if len(images) == 0 {
		c.String(http.StatusNotFound, "not found")
		return
	}

	var imagesInfo []*imageInfo
	for i, image := range images {
		info := getImageInfo(image)
		// Tapping a photo opens it in the full screen viewer.
		info.ImagePath = photoViewerPath(year, month, i+1)
		imagesInfo = append(imagesInfo, info)
	}

	page := makeBasePage(c)
	page.Bare = true
	body, err := templateRender("photos/month", &photosMonthPage{
		basePage:   page,
		PhotoYear:  year,
		MonthName:  month.String(),
		ImagesInfo: imagesInfo,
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

// parseMonth only accepts a two digit month, like 03.
func parseMonth(s string) (time.Month, bool) {
	t, err := time.Parse("01", s)
	return t.Month(), err == nil
}
