echo "1 request body redact: $(curl -s https://httpbin.org/anything -H 'content-type: application/json' -d '{"note":"prototype-secret"}' | tr -d '\n ' | grep -o '"data":"[^,]*' | head -1)"
echo "2 response body redact (term sent in header, echoed in response): $(curl -s https://httpbin.org/anything -H 'X-Note: prototype-secret' -d x | tr -d '\n' | grep -o '"X-Note": *"[^"]*"')"
