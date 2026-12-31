package middleware

import "github.com/gin-gonic/gin"

func Cache() func(c *gin.Context) {
	return func(c *gin.Context) {
		// Only ServeFrontendFiles can confirm this is a real build asset.
		// SPA fallbacks and missing chunks must not inherit an asset lifetime.
		c.Header("Cache-Control", "no-cache")
		c.Header("Cache-Version", "b688f2fb5be447c25e5aa3bd063087a83db32a288bf6a4f35f2d8db310e40b14")
		c.Next()
	}
}
