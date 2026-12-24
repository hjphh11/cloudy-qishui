// qishui-verify opens the official Qishui Music second-verification component
// in a local browser page and prints the component's result as one JSON line.
//
// Protocol: the plugin writes one JSON object to stdin
//   {"decision": {...}, "generalParams": {...}, "noOpen": false}
// The helper serves a loopback page, opens Edge/Chrome, waits for the verify
// component to call back, and prints e.g. {"status":true,...}.
package main

import (
	"crypto/md5"
	"crypto/rand"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

//go:embed assets/*
var assets embed.FS

const (
	apiBase        = "https://api.qishui.com"
	pageUA         = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) SodaMusic/3.2.1 Chrome/136.0.7103.59 Electron/36.4.0-rs.22.release.main.1 TTElectron/36.4.0-rs.22.release.main.1 Safari/537.36"
	verifyTimeout  = 240 * time.Second
	maxReportBytes = 1 << 20
)

type input struct {
	Decision      map[string]any `json:"decision"`
	GeneralParams map[string]any `json:"generalParams"`
	NoOpen        bool           `json:"noOpen"`
}

func main() {
	raw, err := io.ReadAll(io.LimitReader(os.Stdin, 4<<20))
	if err != nil {
		emit(map[string]any{"status": false, "message": "读取参数失败"})
		return
	}
	var in input
	if err := json.Unmarshal(raw, &in); err != nil || in.Decision == nil {
		emit(map[string]any{"status": false, "message": "参数格式无效"})
		return
	}
	if in.GeneralParams == nil {
		in.GeneralParams = map[string]any{}
	}
	decision, err := prepareDecision(in.Decision, in.GeneralParams)
	if err != nil {
		fmt.Fprintln(os.Stderr, "[qishui-verify]", err)
		emit(map[string]any{"status": false, "message": err.Error()})
		return
	}
	if text, _ := decision["url"].(string); strings.TrimSpace(text) == "" {
		emit(map[string]any{"status": false, "message": "汽水音乐没有返回二次验证组件地址"})
		return
	}

	page, err := buildPage(decision, in.GeneralParams)
	if err != nil {
		emit(map[string]any{"status": false, "message": "生成验证页面失败"})
		return
	}

	resultCh := make(chan map[string]any, 1)
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = io.WriteString(w, page)
	})
	static := map[string]string{
		"/react.js":     "assets/react.js",
		"/react-dom.js": "assets/react-dom.js",
		"/sdk-glue.js":  "assets/sdk-glue.js",
	}
	for route, file := range static {
		name := file
		mux.HandleFunc(route, func(w http.ResponseWriter, r *http.Request) {
			data, readErr := assets.ReadFile(name)
			if readErr != nil {
				http.NotFound(w, r)
				return
			}
			contentType := "text/javascript; charset=utf-8"
			if strings.HasSuffix(name, ".css") {
				contentType = "text/css; charset=utf-8"
			}
			w.Header().Set("Content-Type", contentType)
			_, _ = w.Write(data)
		})
	}
	mux.HandleFunc("/__log", func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(io.LimitReader(r.Body, 64<<10))
		fmt.Fprintln(os.Stderr, "[page]", string(body))
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("/__report", func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(io.LimitReader(r.Body, maxReportBytes))
		var result map[string]any
		if err := json.Unmarshal(body, &result); err != nil || result == nil {
			result = map[string]any{"status": false, "message": "验证结果格式无效"}
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_, _ = w.Write([]byte(`{"ok":true}`))
		if f, ok := w.(http.Flusher); ok {
			f.Flush()
		}
		select {
		case resultCh <- result:
		default:
		}
	})

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		emit(map[string]any{"status": false, "message": "无法启动本地验证服务"})
		return
	}
	server := &http.Server{Handler: mux}
	go func() { _ = server.Serve(listener) }()
	pageURL := "http://" + listener.Addr().String() + "/"
	fmt.Fprintln(os.Stderr, "[qishui-verify] READY "+pageURL)
	if !in.NoOpen {
		openBrowser(pageURL)
	}

	select {
	case result := <-resultCh:
		time.Sleep(400 * time.Millisecond)
		_ = server.Close()
		emit(result)
	case <-time.After(verifyTimeout):
		_ = server.Close()
		emit(map[string]any{"status": false, "message": "安全验证超时，请重新登录"})
	}
}

func emit(value map[string]any) {
	encoded, err := json.Marshal(value)
	if err != nil {
		fmt.Println(`{"status":false,"message":"结果编码失败"}`)
		return
	}
	fmt.Println(string(encoded))
}

func textOf(value any) string {
	if value == nil {
		return ""
	}
	if s, ok := value.(string); ok {
		return s
	}
	return fmt.Sprint(value)
}

func formValue(value any) string {
	switch v := value.(type) {
	case nil:
		return ""
	case string:
		return v
	case bool:
		if v {
			return "true"
		}
		return "false"
	case float64:
		if v == float64(int64(v)) {
			return strconv.FormatInt(int64(v), 10)
		}
		return strconv.FormatFloat(v, 'f', -1, 64)
	case json.Number:
		return v.String()
	default:
		b, err := json.Marshal(v)
		if err != nil {
			return fmt.Sprint(v)
		}
		return string(b)
	}
}

func mergeMissing(dst, src map[string]any) {
	for k, v := range src {
		if v == nil {
			continue
		}
		dst[k] = v
	}
}

func prepareDecision(origin map[string]any, general map[string]any) (map[string]any, error) {
	decision := map[string]any{}
	mergeMissing(decision, origin)
	if textOf(decision["verify_portrait_id"]) == "" {
		return nil, errors.New("上游没有返回验证标识 verify_portrait_id")
	}
	if textOf(decision["verify_from"]) != "verify_center" {
		return decision, nil
	}
	values := url.Values{}
	values.Set("aid", "386088")
	for k, v := range decision {
		if k == "is_login" || v == nil {
			continue
		}
		values.Set(k, formValue(v))
	}
	for k, v := range general {
		if v == nil {
			continue
		}
		values.Set(k, formValue(v))
	}
	body := values.Encode()
	req, err := http.NewRequest(http.MethodPost, apiBase+"/passport/safe/pack_verify_ways_data/?aid=386088", strings.NewReader(body))
	if err != nil {
		return nil, errors.New("构造验证请求失败")
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("User-Agent", pageUA)
	req.Header.Set("Accept", "application/json, text/plain, */*")
	req.Header.Set("Origin", apiBase)
	req.Header.Set("Referer", apiBase+"/")
	if portrait := textOf(decision["verify_portrait_id"]); portrait != "" {
		req.Header.Set("x-tt-passport-verify-portrait", portrait)
	}
	req.Header.Set("x-ss-stub", strings.ToUpper(md5Hex(body)))
	req.Header.Set("x-tt-passport-trace-id", randomHex(8))
	req.Header.Set("x-tt-trace-id", traceID())
	client := &http.Client{Timeout: 25 * time.Second}
	res, err := client.Do(req)
	if err != nil {
		return nil, errors.New("获取二次验证方式失败，请检查网络")
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 2<<20))
	if res.StatusCode < 200 || res.StatusCode >= 400 {
		return nil, fmt.Errorf("获取二次验证方式失败（HTTP %d）", res.StatusCode)
	}
	var envelope map[string]any
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return nil, errors.New("二次验证返回了无法解析的数据")
	}
	expanded := envelope
	if nested, ok := envelope["data"].(map[string]any); ok && nested != nil {
		expanded = nested
	}
	if len(expanded) == 0 {
		return nil, errors.New("二次验证返回为空")
	}
	mergeMissing(decision, expanded)
	return decision, nil
}

func buildPage(decision map[string]any, general map[string]any) (string, error) {
	raw, err := assets.ReadFile("assets/index.html")
	if err != nil {
		return "", err
	}
	decisionJSON, err := json.Marshal(decision)
	if err != nil {
		return "", err
	}
	generalJSON, err := json.Marshal(general)
	if err != nil {
		return "", err
	}
	html := string(raw)
	html = strings.Replace(html, "__DECISION__", string(decisionJSON), 1)
	html = strings.Replace(html, "__GENERAL__", string(generalJSON), 1)
	return html, nil
}

func randomBytes(n int) []byte {
	out := make([]byte, n)
	if _, err := rand.Read(out); err != nil {
		for i := range out {
			out[i] = byte(time.Now().UnixNano() >> (i % 8))
		}
	}
	return out
}

func randomHex(n int) string {
	return hex.EncodeToString(randomBytes(n))
}

func md5Hex(value string) string {
	sum := md5.Sum([]byte(value))
	return hex.EncodeToString(sum[:])
}

func traceID() string {
	return "00-" + randomHex(16) + "-" + randomHex(8) + "-01"
}

func openBrowser(pageURL string) {
	// The official verify component calls api.qishui.com from a loopback page,
	// so use a throwaway Edge/Chrome profile with web security disabled.
	profileDir := filepath.Join(os.TempDir(), "qishui-verify-"+randomHex(6))
	_ = os.MkdirAll(profileDir, 0o700)
	for _, browser := range browserCandidates() {
		if browser == "" {
			continue
		}
		if _, err := os.Stat(browser); err != nil {
			continue
		}
		args := []string{
			"--disable-web-security",
			"--disable-features=IsolateOrigins,site-per-process",
			"--user-data-dir=" + profileDir,
			"--no-first-run",
			"--no-default-browser-check",
			"--disable-popup-blocking",
			"--app=" + pageURL,
		}
		if cmd := exec.Command(browser, args...); cmd.Start() == nil {
			fmt.Fprintln(os.Stderr, "[qishui-verify] opened", browser)
			return
		}
	}
	for _, target := range []string{pageURL} {
		if exec.Command("rundll32", "url.dll,FileProtocolHandler", target).Start() == nil {
			fmt.Fprintln(os.Stderr, "[qishui-verify] opened default browser")
			return
		}
	}
	fmt.Fprintln(os.Stderr, "[qishui-verify] please open", pageURL)
}

func browserCandidates() []string {
	var out []string
	if env := os.Getenv("ProgramFiles(x86)"); env != "" {
		out = append(out,
			filepath.Join(env, "Microsoft", "Edge", "Application", "msedge.exe"),
			filepath.Join(env, "Google", "Chrome", "Application", "chrome.exe"),
		)
	}
	if env := os.Getenv("ProgramFiles"); env != "" {
		out = append(out,
			filepath.Join(env, "Microsoft", "Edge", "Application", "msedge.exe"),
			filepath.Join(env, "Google", "Chrome", "Application", "chrome.exe"),
		)
	}
	if env := os.Getenv("LocalAppData"); env != "" {
		out = append(out, filepath.Join(env, "Google", "Chrome", "Application", "chrome.exe"))
	}
	return out
}
