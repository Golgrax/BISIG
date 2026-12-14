/*
 * main.go - Unified media server and authentication proxy for FSL Datasets
 * Copyright 2026 Karl Benjamin R. Bughaw
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package main

import (
	"compress/gzip"
	"io"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/gin-gonic/gin"
)

var gzipPool = sync.Pool{
	New: func() interface{} {
		w, _ := gzip.NewWriterLevel(io.Discard, gzip.BestSpeed)
		return w
	},
}

type gzipResponseWriter struct {
	gin.ResponseWriter
	gz              *gzip.Writer
	headerCommitted bool
	active          bool
	wroteBody       bool
}

func isCompressibleMime(ct string) bool {
	ct = strings.ToLower(ct)
	if ct == "" {
		return false
	}
	return strings.HasPrefix(ct, "text/") ||
		strings.Contains(ct, "javascript") ||
		strings.Contains(ct, "json") ||
		strings.Contains(ct, "svg") ||
		strings.Contains(ct, "gltf") ||
		strings.Contains(ct, "model/") ||
		strings.Contains(ct, "wasm")
}

func (g *gzipResponseWriter) commitCompression() {
	if g.headerCommitted {
		return
	}
	g.headerCommitted = true
	code := g.Status()
	ct := g.Header().Get("Content-Type")
	if code != http.StatusNotModified &&
		code != http.StatusNoContent &&
		code != http.StatusPartialContent &&
		g.Header().Get("Content-Encoding") == "" &&
		isCompressibleMime(ct) {
		g.active = true
		g.Header().Set("Content-Encoding", "gzip")
		g.Header().Add("Vary", "Accept-Encoding")
		g.Header().Del("Content-Length")
	}
}

func (g *gzipResponseWriter) WriteHeader(code int) {
	// Gin's r.Static speculatively calls WriteHeader(404) before resetting to 200; wait until first write to decide gzip.
	g.ResponseWriter.WriteHeader(code)
}

func (g *gzipResponseWriter) WriteHeaderNow() {
	g.commitCompression()
	g.ResponseWriter.WriteHeaderNow()
}

func (g *gzipResponseWriter) Write(data []byte) (int, error) {
	if !g.headerCommitted {
		g.commitCompression()
	}
	if g.active {
		g.wroteBody = true
		return g.gz.Write(data)
	}
	return g.ResponseWriter.Write(data)
}

func (g *gzipResponseWriter) WriteString(s string) (int, error) {
	return g.Write([]byte(s))
}

type writerOnly struct {
	io.Writer
}

// ReadFrom routes io.Copy / http.ServeContent reads through Write so sendfile doesn't bypass gzip.
func (g *gzipResponseWriter) ReadFrom(r io.Reader) (int64, error) {
	if !g.headerCommitted {
		g.commitCompression()
	}
	if !g.active {
		if rf, ok := g.ResponseWriter.(io.ReaderFrom); ok {
			return rf.ReadFrom(r)
		}
	}
	return io.Copy(writerOnly{g}, r)
}

func isStaticCompressiblePath(p string) bool {
	if strings.HasPrefix(p, "/videos/") || strings.HasPrefix(p, "/vm-api/") ||
		strings.HasPrefix(p, "/api/") || strings.HasPrefix(p, "/skeleton_videos/") ||
		strings.HasPrefix(p, "/ws-match") {
		return false
	}
	lower := strings.ToLower(p)
	for _, skip := range []string{".mp4", ".webm", ".png", ".jpg", ".jpeg", ".webp", ".pdf", ".docx"} {
		if strings.HasSuffix(lower, skip) {
			return false
		}
	}
	return true
}

func envOrDefault(key, fallback string) string {
	if val := strings.TrimSpace(os.Getenv(key)); val != "" {
		return val
	}
	return fallback
}

func proxy(target string, stripPrefix string, forcePath string) gin.HandlerFunc {
	remote, _ := url.Parse(target)
	rp := httputil.NewSingleHostReverseProxy(remote)

	rp.Director = func(req *http.Request) {
		req.Header.Set("X-Forwarded-Host", req.Host)
		req.Header.Set("X-Origin-Host", remote.Host)
		req.URL.Scheme = remote.Scheme
		req.URL.Host = remote.Host

		if forcePath != "" {
			req.URL.Path = forcePath
			return
		}

		p := req.URL.Path
		if stripPrefix != "" {
			p = strings.TrimPrefix(p, stripPrefix)
		}
		req.URL.Path = p

		if remote.Path != "" {
			req.URL.Path = filepath.Join(remote.Path, req.URL.Path)
		}
	}

	return func(c *gin.Context) {
		rp.ServeHTTP(c.Writer, c.Request)
	}
}

var videoLookup = make(map[string]string)

const (
	dataDir     = "videos"
	metadataDir = "metadata"
	staticDir   = "dist"
)

func slugify(s string) string {
	s = strings.ToLower(s)
	s = strings.ReplaceAll(s, " ", "-")
	s = strings.ReplaceAll(s, "+", "-")
	s = strings.ReplaceAll(s, "_", "-")
	s = strings.ReplaceAll(s, "(", "")
	s = strings.ReplaceAll(s, ")", "")
	for strings.Contains(s, "--") {
		s = strings.ReplaceAll(s, "--", "-")
	}
	s = strings.Trim(s, "-")
	return s
}

func init() {
	files, err := os.ReadDir(dataDir)
	if err != nil {
		return
	}
	for _, file := range files {
		if !file.IsDir() && strings.HasSuffix(strings.ToLower(file.Name()), ".mp4") {
			name := file.Name()
			lowerName := strings.ToLower(name)
			
			// 1. Direct lowercase match (highest priority)
			videoLookup[lowerName] = name
			
			// 2. Full slugified match (e.g., "i-love-you-variant-a.mp4")
			fullSlug := slugify(name)
			if _, exists := videoLookup[fullSlug]; !exists {
				videoLookup[fullSlug] = name
			}

			// 3. Root slugified match (e.g., "i-love-you.mp4" from "I love you (Variant A).mp4")
			// This allows the base word to work even if it has (Variant A) etc.
			base := strings.TrimSuffix(lowerName, ".mp4")
			// Remove common suffixes like " (variant a)", " variant b", etc.
			base = strings.Split(base, "(")[0]
			base = strings.Split(base, "variant")[0]
			
			rootSlug := slugify(strings.TrimSpace(base)) + ".mp4"
			if _, exists := videoLookup[rootSlug]; !exists {
				videoLookup[rootSlug] = name
			}
		}
	}
}

func main() {
	gin.SetMode(gin.ReleaseMode)

	r := gin.New()
	r.Use(gin.Recovery())

	// Simple CORS
	r.Use(func(c *gin.Context) {
		c.Writer.Header().Set("Access-Control-Allow-Origin", "*")
		c.Writer.Header().Set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
		c.Next()
	})

	// 1. Metadata Route
	r.GET("/api.json", func(c *gin.Context) {
		c.File(filepath.Join(metadataDir, "api.json"))
	})

	tryServeVideo := func(c *gin.Context, p string) bool {
		if actualName, exists := videoLookup[strings.ToLower(p)]; exists {
			c.File(filepath.Join(dataDir, actualName))
			return true
		}
		if actualName, exists := videoLookup[slugify(p)]; exists {
			c.File(filepath.Join(dataDir, actualName))
			return true
		}
		return false
	}

	vmAPITarget := envOrDefault("VM_API_URL", "http://134.185.92.120:8000")
	s2tTarget := envOrDefault("S2T_API_URL", vmAPITarget)
	authTarget := envOrDefault("AUTH_API_URL", "http://localhost:3001")

	// 2. Static Assets, GZip Compression & Browser Cache Headers
	r.Use(func(c *gin.Context) {
		p := c.Request.URL.Path
		lower := strings.ToLower(p)
		if strings.HasPrefix(p, "/assets/") {
			c.Header("Cache-Control", "public, max-age=31536000, immutable")
		} else if strings.HasPrefix(p, "/models/") || strings.HasSuffix(lower, ".png") ||
			strings.HasSuffix(lower, ".jpg") || strings.HasSuffix(lower, ".webp") ||
			strings.HasSuffix(lower, ".pdf") || strings.HasSuffix(lower, ".docx") {
			c.Header("Cache-Control", "public, max-age=604800")
		} else if p == "/" || strings.HasSuffix(lower, ".html") {
			c.Header("Cache-Control", "no-cache")
		}

		if c.Request.Method == http.MethodGet &&
			c.Request.Header.Get("Range") == "" &&
			strings.Contains(c.Request.Header.Get("Accept-Encoding"), "gzip") &&
			isStaticCompressiblePath(p) {
			gz := gzipPool.Get().(*gzip.Writer)
			gz.Reset(c.Writer)

			origWriter := c.Writer
			gw := &gzipResponseWriter{ResponseWriter: origWriter, gz: gz}
			c.Writer = gw
			c.Next()
			c.Writer = origWriter
			if gw.active && gw.wroteBody {
				_ = gz.Close()
			} else {
				gz.Reset(io.Discard)
			}
			gzipPool.Put(gz)
			return
		}
		c.Next()
	})
	r.Static("/assets", filepath.Join(staticDir, "assets"))
	serveVideo := func(c *gin.Context) {
		rel := strings.TrimPrefix(c.Param("filepath"), "/")
		if rel == "" {
			c.JSON(404, gin.H{"error": "Video path missing"})
			return
		}
		if tryServeVideo(c, rel) {
			return
		}
		if !strings.HasSuffix(strings.ToLower(rel), ".mp4") && tryServeVideo(c, rel+".mp4") {
			return
		}
		c.JSON(404, gin.H{"error": "Video not found", "path": rel})
	}
	r.GET("/videos/*filepath", serveVideo)
	r.HEAD("/videos/*filepath", serveVideo)

	// Proxy routes for VM API (Translator & Skeleton Videos)
	r.Any("/vm-api/*proxyPath", proxy(vmAPITarget, "/vm-api", ""))
	r.Any("/skeleton_videos/*proxyPath", proxy(vmAPITarget, "", ""))
	r.Any("/ws-match", proxy(s2tTarget, "", "/ws/match"))

	// Proxy routes for Local API (Auth/DB) - Do NOT strip prefix (Node server expects /api/...)
	r.Any("/api/*proxyPath", proxy(authTarget, "", ""))

	// 3. Catch-all for Videos and Frontend
	r.NoRoute(func(c *gin.Context) {
		path := strings.TrimPrefix(c.Request.URL.Path, "/")
		if path == "" {
			c.File(filepath.Join(staticDir, "index.html"))
			return
		}

		lowerPath := strings.ToLower(path)

		// Try original path
		if tryServeVideo(c, path) {
			return
		}

		// If it doesn't have .mp4, try adding it
		if !strings.HasSuffix(lowerPath, ".mp4") {
			if tryServeVideo(c, path+".mp4") {
				return
			}
		}

		// Try to serve static files (favicon, etc.)
		filePath := filepath.Join(staticDir, path)
		if fileInfo, err := os.Stat(filePath); err == nil && !fileInfo.IsDir() {
			c.File(filePath)
			return
		}

		// If we are on the API port (8080), don't serve the frontend on error
		if os.Getenv("PORT") == "8080" {
			c.JSON(404, gin.H{"error": "Video or file not found", "path": path})
			return
		}

		// Default to Frontend (SPA Routing)
		c.File(filepath.Join(staticDir, "index.html"))
	})

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	log.Printf("🚀 Unified Server starting on :%s\n", port)
	r.Run(":" + port)
}
