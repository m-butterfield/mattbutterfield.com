package controllers

import (
	"context"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"html/template"
	"net"
	"os"
	"time"

	"cloud.google.com/go/pubsub"
	"github.com/gin-gonic/gin"
	"github.com/gin-gonic/gin/render"
	"github.com/m-butterfield/mattbutterfield.com/app/data"
	"github.com/m-butterfield/mattbutterfield.com/app/lib"
	"github.com/m-butterfield/mattbutterfield.com/app/static"
)

const (
	dateDisplayLayout = "January 2 2006"
	templatePath      = "templates/"
)

var (
	baseTemplatePaths = []string{
		templatePath + "image.gohtml",
		templatePath + "base.gohtml",
	}

	authArray []byte
	ds        data.Store
	pubSub    *pubsub.Client
	tc        lib.TaskCreator
)

func Run(port string) error {
	var err error
	if ds, err = data.Connect(); err != nil {
		return err
	}
	if tc, err = lib.NewTaskCreator(); err != nil {
		return err
	}
	pubSub, err = pubsub.NewClient(context.Background(), lib.ProjectID)
	if err != nil {
		return err
	}
	authArray = []byte(os.Getenv("AUTH_TOKEN"))
	if len(authArray) == 0 {
		return errors.New("no value set for AUTH_TOKEN")
	}
	r, err := router()
	if err != nil {
		return err
	}
	return r.Run(net.JoinHostPort("", port))
}

func isLoggedIn(c *gin.Context) bool {
	authValue, err := c.Cookie("auth")
	if err != nil {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(authValue), authArray) == 1
}

type imageInfo struct {
	ImageID          string
	ImagePath        string
	ImageURL         string
	OriginalImageURL string
	ImageWidth       int
	ImageHeight      int
	ImageCaption     string
	ImageDate        string
	ImageLocation    string
	ImageFilm        string
	ImageCamera      string
	ImageLens        string
	EditID           string
	EditImagePath    string
	ImageTags        []*data.Tag
	LinkImage        bool
}

func getImageInfo(image *data.Image) *imageInfo {
	encodedID := encodeImageID(image.ID)
	var tags []*data.Tag
	for i := range image.Tags {
		tags = append(tags, &image.Tags[i])
	}
	return &imageInfo{
		ImageID:          image.ID,
		ImagePath:        makeImagePath(image.ID),
		ImageURL:         lib.ImagesBaseURL + image.PreviewID,
		OriginalImageURL: lib.ImagesBaseURL + image.ID,
		ImageWidth:       image.Width,
		ImageHeight:      image.Height,
		ImageCaption:     image.Caption,
		ImageDate:        image.CreatedAt.Format(dateDisplayLayout),
		ImageLocation:    image.Location,
		ImageCamera:      image.Camera,
		ImageLens:        image.Lens,
		ImageFilm:        image.Film,
		EditID:           encodedID,
		EditImagePath:    "/admin/edit_image/" + encodedID,
		ImageTags:        tags,
		LinkImage:        true,
	}
}

type basePage struct {
	ImagesBaseURL string
	Year          string
	LoggedIn      bool
	Bare          bool // standalone page: no site header or footer
}

type singleImagePage struct {
	*basePage
	*imageInfo
}

func makeSingleImagePage(c *gin.Context, image *data.Image) *singleImagePage {
	return &singleImagePage{
		basePage:  makeBasePage(c),
		imageInfo: getImageInfo(image),
	}
}

func makeBasePage(c *gin.Context) *basePage {
	return &basePage{
		ImagesBaseURL: lib.ImagesBaseURL,
		Year:          time.Now().Format("2006"),
		LoggedIn:      isLoggedIn(c),
	}
}

func makeImagePath(imageID string) string {
	return "/img/" + encodeImageID(imageID)
}

func decodeImageID(encodedID string) (string, error) {
	imageID, err := base64.URLEncoding.DecodeString(encodedID)
	if err != nil {
		return "", err
	}
	return string(imageID), nil
}

func encodeImageID(imageID string) string {
	return base64.URLEncoding.EncodeToString([]byte(imageID))
}

func templateRender(name string, data interface{}) (render.Render, error) {
	paths := append([]string{templatePath + name + ".gohtml"}, baseTemplatePaths...)
	tmpl, err := template.ParseFS(static.FS{}, paths...)
	if err != nil {
		return nil, err
	}
	return render.HTML{
		Template: tmpl,
		Data:     data,
	}, nil
}
