#!/bin/sh
# 日记账本 · 飞牛桌面入口 CGI
# 飞牛用 /cgi/ThirdParty/diarybook/index.cgi/ 打开应用时，
# 由本脚本把请求原样转发到本机 8650 上的 Python 服务（本机回环，不出网）。

TARGET_HOST=127.0.0.1
TARGET_PORT=8650
TARGET_SCHEME=http

PORT_FILE=""
if [ -n "${TRIM_PKGVAR:-}" ]; then
    PORT_FILE="${TRIM_PKGVAR}/runtime-ports.env"
elif [ -n "${SCRIPT_FILENAME:-}" ]; then
    case "${SCRIPT_FILENAME}" in
        */ui/index.cgi) PORT_FILE="${SCRIPT_FILENAME%/ui/index.cgi}/var/runtime-ports.env" ;;
    esac
fi
if [ -n "$PORT_FILE" ] && [ -r "$PORT_FILE" ]; then
    . "$PORT_FILE"
fi
if [ -n "${BACKEND_PORT:-}" ]; then TARGET_PORT="$BACKEND_PORT"; fi

REQ_URI=${REQUEST_URI:-""}
URI_NO_QUERY="${REQ_URI%%\?*}"
QUERY_STRING=${QUERY_STRING:-""}

# 结尾没有斜杠时补一个，页面里的 style.css / app.js 相对路径才能正确解析
case "$URI_NO_QUERY" in
    */index.cgi)
        if [ -n "$QUERY_STRING" ]; then
            LOCATION="${URI_NO_QUERY}/?${QUERY_STRING}"
        else
            LOCATION="${URI_NO_QUERY}/"
        fi
        printf "Status: 302 Found\r\n"
        printf "Location: %s\r\n" "$LOCATION"
        printf "Content-Type: text/plain; charset=utf-8\r\n"
        printf "Cache-Control: no-store\r\n\r\n"
        printf "Redirecting\n"
        exit 0
        ;;
esac

case "$URI_NO_QUERY" in
    *index.cgi*) REL_PATH="${URI_NO_QUERY#*index.cgi}" ;;
    *)           REL_PATH="$URI_NO_QUERY" ;;
esac

if [ -z "$REL_PATH" ]; then REL_PATH="/"; fi

case "$REL_PATH" in
    *..*)
        printf "Status: 400 Bad Request\r\n"
        printf "Content-Type: text/plain; charset=utf-8\r\n\r\n"
        printf "Bad Request\n"
        exit 1
        ;;
esac

TARGET_URL="${TARGET_SCHEME}://${TARGET_HOST}:${TARGET_PORT}${REL_PATH}"
if [ -n "$QUERY_STRING" ]; then
    TARGET_URL="${TARGET_URL}?${QUERY_STRING}"
fi

set -- -s --max-time 300
case "${REMOTE_ADDR:-}" in
    ''|*[!0-9a-fA-F:.]*) ;;
    *) set -- "$@" -H "x-real-ip: $REMOTE_ADDR" ;;
esac
[ -n "${HTTP_ACCEPT:-}" ]          && set -- "$@" -H "accept: $HTTP_ACCEPT"
[ -n "${HTTP_ACCEPT_LANGUAGE:-}" ] && set -- "$@" -H "accept-language: $HTTP_ACCEPT_LANGUAGE"
[ -n "${HTTP_USER_AGENT:-}" ]      && set -- "$@" -H "user-agent: $HTTP_USER_AGENT"
[ -n "${HTTP_AUTHORIZATION:-}" ]   && set -- "$@" -H "authorization: $HTTP_AUTHORIZATION"
[ -n "${HTTP_COOKIE:-}" ]          && set -- "$@" -H "cookie: $HTTP_COOKIE"
[ -n "${HTTP_REFERER:-}" ]         && set -- "$@" -H "referer: $HTTP_REFERER"

METHOD=${REQUEST_METHOD:-GET}
set -- "$@" -X "$METHOD"
case "$METHOD" in
    POST|PUT|PATCH|DELETE)
        set -- "$@" -H "Content-Type: ${CONTENT_TYPE:-application/json}"
        set -- "$@" --data-binary @-
        ;;
esac

HEADER_FILE=$(mktemp)
BODY_FILE=$(mktemp)
trap 'rm -f "$HEADER_FILE" "$BODY_FILE"' EXIT

curl "$@" -D "$HEADER_FILE" -o "$BODY_FILE" "$TARGET_URL" >/dev/null 2>&1
if [ $? -ne 0 ]; then
    printf "Status: 502 Bad Gateway\r\n"
    printf "Content-Type: text/plain; charset=utf-8\r\n"
    printf "Cache-Control: no-store\r\n\r\n"
    printf "连不上日记账本后端（端口 8650）。请到应用中心把「日记账本」停止再启动一次。\n"
    exit 0
fi

STATUS_LINE=$(grep '^HTTP/' "$HEADER_FILE" | tail -1 | tr -d '\r')
STATUS_CODE=$(echo "$STATUS_LINE" | awk '{print $2}')
STATUS_TEXT=$(echo "$STATUS_LINE" | awk '{$1=""; $2=""; sub("^[ \t]+", ""); print}')

if [ -n "$STATUS_CODE" ] && [ "$STATUS_CODE" != "200" ]; then
    printf "Status: %s %s\r\n" "$STATUS_CODE" "$STATUS_TEXT"
fi

CT_LINE=$(grep -i '^content-type:' "$HEADER_FILE" | tail -1 | tr -d '\r')
CACHE_LINE=$(grep -i '^cache-control:' "$HEADER_FILE" | tail -1 | tr -d '\r')
CL_LINE=$(grep -i '^content-length:' "$HEADER_FILE" | tail -1 | tr -d '\r')

if [ -n "$CT_LINE" ]; then
    printf "%s\r\n" "$CT_LINE"
else
    case "$REL_PATH" in
        *.js)    printf "Content-Type: text/javascript; charset=utf-8\r\n" ;;
        *.css)   printf "Content-Type: text/css; charset=utf-8\r\n" ;;
        *.png)   printf "Content-Type: image/png\r\n" ;;
        *.html|/) printf "Content-Type: text/html; charset=utf-8\r\n" ;;
        *)       printf "Content-Type: application/octet-stream\r\n" ;;
    esac
fi

case "$REL_PATH" in
    /|/index.html|*.html)
        printf "Cache-Control: private, no-store, no-cache, max-age=0, must-revalidate\r\n"
        ;;
    *)
        if [ -n "$CACHE_LINE" ]; then printf "%s\r\n" "$CACHE_LINE"; fi
        ;;
esac

if [ -n "$CL_LINE" ]; then printf "%s\r\n" "$CL_LINE"; fi
printf "\r\n"
cat "$BODY_FILE"
