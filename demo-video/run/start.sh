#!/bin/bash
cd ~/workspace/hsk-sentinel-trader
# dashboard (port 8080)
(PORT=8080 nohup npm run dashboard > demo-video/run/dashboard.log 2>&1 & echo $! > demo-video/run/dashboard.pid)
# agent paper mode (writes state.json)
(nohup npm start > demo-video/run/agent.log 2>&1 & echo $! > demo-video/run/agent.pid)
# slides server (port 8090)
(cd demo-video/slides && nohup python3 -m http.server 8090 --bind 127.0.0.1 > ../run/slides.log 2>&1 & echo $! > ../run/slides.pid)
# chromium headless for CDP recording
(nohup ~/.cache/ms-playwright/chromium-1187/chrome-linux/chrome --headless=new --no-sandbox --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --window-size=1280,720 --remote-debugging-port=9222 about:blank > demo-video/run/chrome.log 2>&1 & echo $! > demo-video/run/chrome.pid)
sleep 12
echo "--- dashboard:"; curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8080/
echo "--- slides:"; curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8090/slide1.html
echo "--- cdp:"; curl -s http://127.0.0.1:9222/json/version | head -c 120; echo
echo "--- state:"; curl -s http://127.0.0.1:8080/api/state | head -c 400; echo
echo "--- pids:"; cat demo-video/run/*.pid
