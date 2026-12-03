# End-to-end check of the web app in a phone-sized Chromium.
import functools, http.server, os, threading
from playwright.sync_api import sync_playwright
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory='www')
H.func.log_message = lambda *a: None
s = http.server.ThreadingHTTPServer(('127.0.0.1', 8765), H)
threading.Thread(target=s.serve_forever, daemon=True).start()
os.makedirs('shots', exist_ok=True)
open('shots/cube.obj','w').write('v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nv 0 0 1\nv 1 0 1\nv 1 1 1\nv 0 1 1\nf 1 4 3 2\nf 5 6 7 8\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n')
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    pg = b.new_page(viewport={'width':390,'height':780}, has_touch=True)
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    answers = ['Test']
    pg.on('dialog', lambda d: d.accept(answers.pop(0)) if d.type=='prompt' and answers else d.accept())
    pg.goto('http://127.0.0.1:8765')
    pg.click('#new'); pg.wait_for_selector('#editor', state='visible')
    pg.set_input_files('#file', 'shots/cube.obj'); pg.wait_for_selector('#models button')
    for _ in range(5):
        n = pg.locator('#models button').count(); pg.click('#dup')
        pg.wait_for_function(f"document.querySelectorAll('#models button').length>{n}")
    assert pg.is_visible('#warn')
    pg.click('#hide'); pg.click('#save'); pg.wait_for_selector('#status:text("Saved")')
    pg.screenshot(path='shots/editor.png')
    pg.reload(); pg.locator('#all .card').first.click()
    pg.wait_for_function("document.querySelectorAll('#models button').length==6")
    assert 'hidden' in pg.inner_text('#models')
    pg.click('#back'); pg.wait_for_selector('#home', state='visible')
    pg.locator('#all .card button:text("Duplicate")').click()
    pg.wait_for_function("document.querySelectorAll('#all .card').length==2")
    answers.append('Renamed'); pg.locator('#all .card button:text("Rename")').first.click()
    pg.wait_for_selector('#all b:text("Renamed")')
    pg.locator('#all .card button:text("Delete")').first.click()
    pg.wait_for_function("document.querySelectorAll('#all .card').length==1")
    pg.screenshot(path='shots/home.png')
    assert not errors, errors
    print('ALL PASSED')
    b.close()
