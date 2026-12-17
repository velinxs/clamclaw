echo "1 GET /mail.txt: $(curl -s --max-time 10 -w ' http=%{http_code}' http://host.openshell.internal:18081/mail.txt 2>&1 | tail -c 200)"
echo "2 GET / (not in rules): $(curl -s --max-time 10 -o /dev/null -w '%{http_code}' http://host.openshell.internal:18081/)"
