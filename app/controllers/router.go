package controllers

import (
	"github.com/gin-gonic/gin"
	"github.com/m-butterfield/mattbutterfield.com/app/lib"
	"github.com/m-butterfield/mattbutterfield.com/app/static"
	"net/http"
	"path"
)

func router() (*gin.Engine, error) {
	r, err := lib.BaseRouter()
	if err != nil {
		return nil, err
	}

	fs := http.FileServer(http.FS(static.FS{}))
	addStaticHandler(r, "/css", fs)
	addStaticHandler(r, "/js", fs)

	r.GET("/favicon.ico", favicon)
	r.GET("/", index)
	r.GET("/login", login)
	r.POST("/login", loginUser)
	r.GET("/img/:id", home)
	r.GET("/blog", blog)
	r.GET("/blog/:entryName", blogEntry)
	r.GET("/heatmap", heatmap)
	r.GET("/music", music)
	r.GET("/photos", photos)
	r.GET("/photos/:year", photosYear)
	r.GET("/photos/:year/:number", photosViewer)
	r.POST("/strava_webhook", stravaWebhook)
	//r.GET("/strava_webhook", stravaWebhook) // needed if adding new webhook subscription
	r.GET("/video", video)
	r.GET("/video/connections", videoConnections)
	r.GET("/tag/:names", tagImages)

	adminGroup := r.Group("/admin")
	adminGroup.Use(authRequired)
	adminGroup.GET("/", admin)
	adminGroup.GET("/upload_music", uploadMusic)
	adminGroup.GET("/upload_image", uploadImage)
	adminGroup.POST("/signed_upload_url", signedUploadURL)
	adminGroup.GET("/edit_image/:id", editImage)
	adminGroup.POST("/update_image", updateImage)
	adminGroup.POST("/delete_image", deleteImage)
	adminGroup.POST("/save_song", saveSong)
	adminGroup.POST("/save_image", saveImage)

	return r, nil
}

func addStaticHandler(r *gin.Engine, prefix string, fileServer http.Handler) {
	handler := func(c *gin.Context) {
		// Make browsers check for a newer file on every load (a cheap 304 when
		// nothing changed), so a deploy never pairs new pages with stale css or js.
		c.Header("Cache-Control", "no-cache")
		fileServer.ServeHTTP(c.Writer, c.Request)
	}
	pattern := path.Join(prefix, "/*filepath")
	r.GET(pattern, handler)
	r.HEAD(pattern, handler)
}
