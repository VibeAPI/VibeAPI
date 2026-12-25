package router

import (
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/gin-gonic/gin"
)

func setSupportRouter(engine *gin.Engine, api *gin.RouterGroup) {
	engine.GET("/api/support/live", middleware.GlobalAPIRateLimit(), controller.SupportSocket)
	settings := api.Group("/support/settings", middleware.DisableCache(), middleware.RootAuth())
	settings.GET("", controller.SupportSettings)
	settings.PUT("", middleware.UserCriticalRateLimit("support-settings"), controller.SupportSettings)
	settings.POST("/:test", middleware.UserCriticalRateLimit("support-test"), controller.SupportSettings)
	group := api.Group("/support", middleware.DisableCache(), middleware.UserAuth())
	group.GET("/info", controller.SupportInfo)
	group.PUT("/presence", controller.SupportPresence)
	group.GET("/threads", controller.SupportIndex)
	group.GET("/threads/:id", controller.SupportDetail)
	group.GET("/threads/:id/files/:file", middleware.DownloadRateLimit(), controller.SupportDownload)
	group.POST("/threads", middleware.SupportRateLimit(), controller.SupportSend)
	group.POST("/threads/:id/messages", middleware.SupportRateLimit(), controller.SupportSend)
	group.POST("/threads/:id/action", controller.SupportChange)
	group.POST("/threads/:id/translate", middleware.SupportRateLimit(), controller.SupportTranslate)
}
