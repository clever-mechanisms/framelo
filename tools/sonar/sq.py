#!/usr/bin/env python3
"""Tiny SonarQube Web API client. Reads the token from the repo's .sonar.txt; never prints it.

usage: sq.py GET  <api/path?query>            -> prints JSON
       sq.py POST <api/path> key=value ...    -> prints JSON / status
"""
import base64
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

CONF = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".sonar.txt")


def load_conf():
    conf = {}
    with open(CONF) as handle:
        for line in handle:
            if "=" in line:
                key, value = line.strip().split("=", 1)
                conf[key] = value
    return conf


def call(method, path, params=None):
    conf = load_conf()
    url = conf["SONAR_URL"].rstrip("/") + "/" + path.lstrip("/")
    data = None
    if method == "POST":
        data = urllib.parse.urlencode(params or {}).encode()
    request = urllib.request.Request(url, data=data, method=method)
    token = base64.b64encode((conf["SONAR_API_KEY"] + ":").encode()).decode()
    request.add_header("Authorization", "Basic " + token)
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            body = response.read().decode()
            return response.status, body
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode()


if __name__ == "__main__":
    method, path, *rest = sys.argv[1:]
    params = dict(item.split("=", 1) for item in rest)
    status, body = call(method, path, params)
    if status >= 400:
        print(f"HTTP {status}: {body}", file=sys.stderr)
        sys.exit(1)
    print(body if body else f"HTTP {status}")
