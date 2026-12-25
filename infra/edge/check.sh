#!/bin/sh
# Exercise only a disposable local proxy and a synthetic upstream.
set -eu
umask 077
case "${DOCKER_HOST:-$(docker context inspect --format '{{(index .Endpoints "docker").Host}}')}" in
  unix://*|npipe://*) ;;
  *) echo 'A local Docker daemon is required' >&2; exit 1 ;;
esac
dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
tmp=$(mktemp -d)
upstream=
proxy=
cleanup() {
  if [ -n "$proxy" ]; then docker stop -t 2 "$proxy" >/dev/null; fi
  if [ -n "$upstream" ]; then docker stop -t 2 "$upstream" >/dev/null; fi
  for file in "$tmp"/*; do if [ -f "$file" ]; then unlink "$file"; fi; done
  rmdir "$tmp"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
openssl req -newkey rsa:2048 -nodes -x509 -days 1 -subj /CN=updates.example.com \
  -addext subjectAltName=DNS:updates.example.com -keyout "$tmp/privkey.pem" \
  -out "$tmp/fullchain.pem" 2>"$tmp/openssl.log"

upstream=$(docker run --rm -d -p 127.0.0.1::443 node:22.24.0-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298 node -e '
  require("node:http").createServer(async (req,res)=>{
    let body="";
    for await(const part of req) body+=part;
    const h=req.headers;
    res.setHeader("Set-Cookie","check=synthetic-only");
    res.setHeader("Refresh","0; url=https://example.invalid/");
    if(req.url==="/device/resolve" && /^30[0123578]$/.test(body)){
      res.writeHead(Number(body), {Location:"https://example.invalid/"});
      return res.end();
    }
    if(h.authorization || h.cookie || h["x-now-session"] || h["x-forwarded-proto"]!=="https" ||
       (req.method==="POST" && (h["content-type"]!=="application/json" || body!=="{}"))) res.statusCode=400;
    res.end("fixture");
  }).listen(3000,"127.0.0.1")')
# The proxy shares only the fixture's network namespace and its loopback interface.
docker run --rm --network="container:$upstream" -v "$dir/nginx.conf:/etc/nginx/nginx.conf:ro" \
  -v "$tmp:/etc/nginx/tls:ro" --entrypoint nginx nginx:1.30.9-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce -t
proxy=$(docker run --rm -d --network="container:$upstream" -v "$dir/nginx.conf:/etc/nginx/nginx.conf:ro" \
  -v "$tmp:/etc/nginx/tls:ro" --entrypoint nginx nginx:1.30.9-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce -g 'daemon off;')
port=$(docker port "$upstream" 443/tcp | cut -d: -f2)
call() {
  endpoint=$1
  shift
  curl -q --noproxy '*' --cacert "$tmp/fullchain.pem" --max-time 5 -sS \
    --connect-to "updates.example.com:443:127.0.0.1:$port" -w '%{http_code}' -o /dev/null \
    -H 'Authorization: Bearer synthetic-only' -H 'Cookie: check=synthetic-only' \
    -H 'X-Now-Session: 1' -H 'Content-Type: application/json' "$@" "https://updates.example.com$endpoint"
}
expect() {
  expected=$1
  shift
  response=$(call "$@")
  if [ "$response" != "$expected" ]; then echo "$1 expected $expected got $response" >&2; exit 1; fi
}

sleep 1
chunk=/device/chunks/$(printf '%064d' 0)
expect 200 /device/resolve -d '{}' -D "$tmp/headers"
if grep -Eiq '^(Set-Cookie|Refresh|Location):' "$tmp/headers"; then exit 1; fi
for code in 300 301 302 303 305 307 308; do
  expect 502 /device/resolve -d "$code" -D "$tmp/headers"
  if grep -Eiq '^(Set-Cookie|Refresh|Location):' "$tmp/headers"; then exit 1; fi
done
expect 200 /device/events -d '{}'
expect 200 "$chunk"
for path in / /health /metrics /management/me /auth/oidc /device/resolve /device/events /device/chunks/short; do
  expect 404 "$path"
done
expect 404 "$chunk" -d '{}'
expect 404 '/device/resolve?test=synthetic-only' -d '{}'
dd if=/dev/zero of="$tmp/body" bs=1024 count=101 2>/dev/null
expect 413 /device/events --data-binary "@$tmp/body"
limit=0
for i in $(seq 1 50); do
  case "$(call /device/events -d '{}')" in
    200) ;;
    429) limit=1; break ;;
    *) exit 1 ;;
  esac
done
test "$limit" = 1
test -z "$(docker logs "$proxy" 2>&1)"
echo 'TLS, routing, header filtering, redirect rejection, size and rate limits and log suppression passed'
