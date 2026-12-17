#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

if [ ! -f .clasp.json ]; then
  echo "请先用 .clasp.json 绑定 Apps Script 项目。" >&2
  exit 1
fi

# Node 客户端不会自动继承 macOS 的本机代理。只在本次同步进程中使用。
if [ -z "${HTTPS_PROXY:-}${https_proxy:-}" ] && [ -x /usr/sbin/scutil ]; then
  proxy=$(/usr/sbin/scutil --proxy | awk '
    $1 == "HTTPSEnable" { enabled = $3 }
    $1 == "HTTPSProxy" { host = $3 }
    $1 == "HTTPSPort" { port = $3 }
    END { if (enabled == 1 && host == "127.0.0.1" && port ~ /^[0-9]+$/)
      print "http://" host ":" port }')
  if [ -n "$proxy" ]; then export HTTPS_PROXY="$proxy"; fi
fi

node --test
exec clasp push
