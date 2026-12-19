"""Local dev server for app/: like `python3 -m http.server`, but tells the browser not to cache, so edited ES
modules (which `?v=N` on the page URL does not reach) are always fresh. Run: python3 research/serve.py"""
import functools, http.server, pathlib

class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

app = pathlib.Path(__file__).resolve().parent.parent / 'app'
http.server.ThreadingHTTPServer(('127.0.0.1', 8765), functools.partial(NoCache, directory=str(app))).serve_forever()
