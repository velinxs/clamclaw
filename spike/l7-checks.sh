echo "1 allowed GET /get: $(curl -s -o /dev/null -w '%{http_code}' https://httpbin.org/get)"
echo "2 POST /post (L7 deny): $(curl -s -o /tmp/b -w '%{http_code}' -X POST https://httpbin.org/post); body: $(head -c 300 /tmp/b)"
echo "3 other host example.com: $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 https://example.com 2>&1; echo " exit=$?")"
echo "4 python to allowed host: $(python3 -c "
import urllib.request
try:
  print(urllib.request.urlopen('https://httpbin.org/get',timeout=10).status)
except Exception as e:
  print('blocked:',type(e).__name__,str(e)[:150])")"
