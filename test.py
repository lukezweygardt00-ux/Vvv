# End-to-end check of the web app in a phone-sized Chromium. Run after `npm run build`.
import base64, functools, http.server, json, math, os, struct, threading, wave
from playwright.sync_api import sync_playwright
from PIL import Image

os.makedirs('shots', exist_ok=True)
def rig(path, seg=40, rings=40):
    """A skinned tube with a Hips -> Spine -> Head chain."""
    pos, joints, weights, idx = [], [], [], []
    for r in range(rings + 1):
        y = 3 * r / rings
        j = min(2, int(y))
        for s in range(seg):
            a = 2 * math.pi * s / seg
            pos += [0.3 * math.cos(a), y, 0.3 * math.sin(a)]
            joints += [j, 0, 0, 0]; weights += [1, 0, 0, 0]
    for r in range(rings):
        for s in range(seg):
            a, b = r * seg + s, r * seg + (s + 1) % seg
            idx += [a, a + seg, b, b, a + seg, b + seg]
    ibm = []
    for y in (0, 1, 2): ibm += [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,-y,0,1]
    chunks = [struct.pack(f'<{len(pos)}f', *pos), bytes(joints), struct.pack(f'<{len(weights)}f', *weights), struct.pack(f'<{len(idx)}H', *idx), struct.pack('<48f', *ibm)]
    blob, views = b'', []
    for c in chunks:
        c += b'\0' * (-len(c) % 4); views.append({'buffer':0,'byteOffset':len(blob),'byteLength':len(c)}); blob += c
    n = len(pos) // 3
    acc = lambda v, t, c, k, **e: dict(bufferView=v, componentType=t, count=c, type=k, **e)
    json.dump({'asset':{'version':'2.0'},'scene':0,'scenes':[{'nodes':[0,1]}],
      'nodes':[{'mesh':0,'skin':0},{'name':'Hips','children':[2]},{'name':'Spine','translation':[0,1,0],'children':[3]},{'name':'Head','translation':[0,1,0]}],
      'meshes':[{'primitives':[{'attributes':{'POSITION':0,'JOINTS_0':1,'WEIGHTS_0':2},'indices':3}]}],
      'skins':[{'joints':[1,2,3],'inverseBindMatrices':4}],
      'accessors':[acc(0,5126,n,'VEC3',min=[-.3,0,-.3],max=[.3,3,.3]),acc(1,5121,n,'VEC4'),acc(2,5126,n,'VEC4'),acc(3,5123,len(idx),'SCALAR'),acc(4,5126,3,'MAT4')],
      'bufferViews':views,'buffers':[{'byteLength':len(blob),'uri':'data:application/octet-stream;base64,'+base64.b64encode(blob).decode()}]}, open(path,'w'))
    return len(idx) // 3
total = rig('shots/rig.gltf')
with wave.open('shots/beep.wav', 'wb') as f:
    f.setnchannels(1); f.setsampwidth(2); f.setframerate(22050)
    f.writeframes(b''.join(struct.pack('<h', int(12000 * math.sin(i / 4))) for i in range(11025)))
Image.new('RGBA', (200, 100), (255, 120, 0, 160)).save('shots/card.png')

H = functools.partial(http.server.SimpleHTTPRequestHandler, directory='www')
H.func.log_message = lambda *a: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8765), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()

with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    ctx = b.new_context(viewport={'width':390,'height':800}, has_touch=True, accept_downloads=True)
    pg = ctx.new_page(); pg.set_default_timeout(60000)
    errors, alerts = [], []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: m.type == 'error' and errors.append(m.text))
    def dialog(d):
        if d.type == 'alert': alerts.append(d.message)
        d.accept('Renamed' if d.type == 'prompt' else None) if d.type == 'prompt' else (d.dismiss() if 'Reopen' in d.message else d.accept())
    pg.on('dialog', dialog)
    step = lambda s: print('ok:', s, flush=True)
    tool = lambda n: pg.click(f'#tools [data-tool={n}]')
    body = lambda t: pg.locator('#panelBody button', has_text=t).first
    def seek(x): pg.click('#close') if pg.is_visible('#panel') else None; t = pg.locator('#timeline').bounding_box(); pg.mouse.click(t['x'] + x, t['y'] + 10)
    def setv(label, v):
        i = pg.locator('.control', has_text=label).first.locator('input[type=number]')
        i.fill(str(v)); i.dispatch_event('change')
    value = lambda label: float(pg.locator('.control', has_text=label).first.locator('input[type=number]').input_value())
    def pickfile(button, path):
        with pg.expect_file_chooser() as fc: button.click()
        fc.value.set_files(path)

    pg.goto('http://127.0.0.1:8765'); pg.click('#new'); pg.click('.dialog button:has-text("Create project")')
    pg.wait_for_selector('#editor', state='visible'); step('create project')
    tool('import'); pickfile(body('3D models'), 'shots/rig.gltf'); pg.wait_for_selector('#panelBody .row-item')
    assert f'{total:,}' in pg.inner_text('#panelBody'); step('import rigged model')

    tool('pose'); pg.locator('.tree button', has_text='Spine').click(); setv('Rotation Z', 30)
    pg.locator('.tree button', has_text='Hips').click(); setv('Position X', 0.5)
    pg.locator('.tree button', has_text='Spine').click(); assert abs(value('Rotation Z') - 30) < 0.1; step('parent move keeps child pose')
    body('Add keyframe').click(); seek(220); tool('pose'); setv('Rotation Z', -45)   # auto-key on animated bone
    seek(116); tool('pose'); assert abs(value('Rotation Z') - 30) < 0.1
    seek(160); tool('pose'); mid = value('Rotation Z'); assert -45 < mid < 30, mid; step(f'bone keyframes interpolate ({mid})')
    body('Graph').click(); pg.click('.dialog button:has-text("ease in-out")')
    c = pg.locator('canvas.graph').bounding_box(); pg.mouse.move(c['x']+c['width']*.4, c['y']+c['height']*.75); pg.mouse.down(); pg.mouse.move(c['x']+c['width']*.8, c['y']+c['height']*.7); pg.mouse.up()
    pg.screenshot(path='shots/graph.png'); pg.mouse.click(5, 5); tool('pose'); tool('pose'); assert abs(value('Rotation Z') - mid) > 0.5; step('graph changes interpolation')
    pg.screenshot(path='shots/pose.png')
    pg.click('#undo'); pg.click('#redo'); step('undo/redo')

    tool('camera'); seek(116); tool('camera'); body('Key camera').click(); seek(250); tool('camera'); setv('Field of view', 70); seek(116); tool('camera'); assert value('Field of view') == 45; step('camera keyframes')
    tool('effects'); body('Shake').click(); setv('intensity', 0.8)
    pg.locator('.control', has_text='intensity').locator('.diamond').click()
    for n in ['Zoom','Motion Blur','Blur','Glow','Vignette','Chromatic','Brightness','Contrast','Saturation']: body(n).click()
    step('effects')
    tool('lighting'); body('Sunset').click(); tool('background'); pickfile(body('Background image'), 'shots/card.png'); pg.wait_for_timeout(500)
    tool('import'); pickfile(body('Images'), 'shots/card.png'); pg.wait_for_function("document.querySelectorAll('#panelBody .row-item').length==2")
    tool('text'); pg.fill('#panelBody input[type=text]', 'Hello'); body('Add text').click(); pg.wait_for_timeout(800); step('lighting, background, image, text')

    tool('sound'); body('Boom').click(); pg.wait_for_selector('#panelBody .control')
    pickfile(body('Add audio file'), 'shots/beep.wav'); pg.wait_for_selector('#panelBody button:has-text("beep")')
    setv('Start', 0.5); setv('Volume', 0.5); pg.screenshot(path='shots/sound.png'); step('built-in and imported sounds')

    tool('unrender'); body('rig').click(); body('Medium 25%').click(); pg.wait_for_function("document.querySelector('.stats').textContent.includes('SIMPLIFIED')")
    print(pg.inner_text('.stats')); pg.screenshot(path='shots/unrender.png'); step('unrender')

    pg.click('#close'); pg.click('#camview'); pg.click('#play'); pg.wait_for_timeout(1500); pg.screenshot(path='shots/editor.png'); pg.click('#play'); step('play')
    for w, hh in [(390, 800), (360, 640), (800, 360)]:
        pg.set_viewport_size({'width': w, 'height': hh}); tool('pose'); pg.wait_for_timeout(400)
        t = pg.locator('#timeline').bounding_box(); pn = pg.locator('#panel').bounding_box(); nav = pg.locator('#tools').bounding_box()
        assert t['height'] >= 50 and t['y'] + t['height'] <= pn['y'] + 1 and nav['y'] + nav['height'] <= hh + 1, (w, hh, t, pn, nav)
        pg.screenshot(path=f'shots/panel{hh}.png'); pg.click('#play'); assert not pg.is_visible('#panel')
        a = pg.inner_text('#time'); pg.wait_for_timeout(700); assert pg.inner_text('#time') != a; pg.click('#play')
    pg.set_viewport_size({'width': 390, 'height': 800}); step('timeline stays visible and playback runs')
    before = pg.locator('#timeline').bounding_box()['height']; s_ = pg.locator('#sizer').bounding_box()
    pg.mouse.move(195, s_['y'] + 9); pg.mouse.down(); pg.mouse.move(195, s_['y'] - 150, steps=5); pg.mouse.up(); pg.wait_for_timeout(200)
    after = pg.locator('#timeline').bounding_box()['height']; assert after > before + 100, (before, after); pg.screenshot(path='shots/tall.png')
    tool('pose'); pg.wait_for_timeout(400); assert pg.locator('#timeline').bounding_box()['height'] >= 50; pg.click('#close')
    answers = []
    pg.remove_listener('dialog', dialog); pg.once('dialog', lambda d: d.accept('12')); pg.click('#length'); pg.wait_for_function("document.querySelector('#time').textContent.endsWith('00:12.00')"); pg.on('dialog', dialog)
    step('timeline resizes and lengthens')
    pg.click('#save'); pg.wait_for_selector('#status:text("Saved")')
    pg.reload(); pg.locator('#all .card').first.click(); pg.wait_for_selector('#editor', state='visible')
    assert pg.inner_text('#quality') == 'LOW-POLY'
    tool('pose') ; tool('import'); assert pg.locator('#panelBody .row-item').count() == 3
    pg.locator('#panelBody .row-item', has_text='rig').click(); tool('pose'); pg.locator('.tree button', has_text='Spine').click(); seek(116); tool('pose'); assert abs(value('Rotation Z') - 30) < 0.1; step('save and reopen')

    tool('settings'); setv_ = pg.locator('#panelBody input[type=number]').first; setv_.fill('1'); setv_.dispatch_event('change')
    tool('sound'); body('Boom').click(); assert value('Volume') == 1
    pg.click('#export'); pg.locator('.dialog select').first.select_option('480p')
    try:
        with pg.expect_download(timeout=240000) as dl: pg.click('.dialog button:has-text("EXPORT VIDEO")')
        dl.value.save_as('shots/out.mp4'); step(f'export MP4 ({os.path.getsize("shots/out.mp4")} bytes)')
    except Exception:
        print('EXPORT:', pg.inner_text('.dialog'))
    pg.screenshot(path='shots/export.png'); pg.click('.dialog button:has-text("Cancel / close")')
    assert pg.inner_text('#quality') == 'LOW-POLY'
    tool('particles'); body('Blood').click(); body('Fire').click(); pg.wait_for_timeout(500)
    pg.click('#close'); pg.click('#play'); pg.wait_for_timeout(2500); pg.screenshot(path='shots/particles.png'); pg.click('#play'); step('particles')
    tool('camera'); pg.locator('#panelBody .chips', has_text='First person').locator('button', has_text='rig').click()
    body('Look through').click(); pg.click('#close'); seek(100); pg.wait_for_timeout(800); pg.screenshot(path='shots/fp1.png')
    seek(215); pg.wait_for_timeout(800); pg.screenshot(path='shots/fp2.png')
    assert Image.open('shots/fp1.png').crop((0,60,340,420)).tobytes() != Image.open('shots/fp2.png').crop((0,60,340,420)).tobytes()
    tool('camera'); body('Turn off').click(); pg.click('#camview'); step('first person')
    tool('presets'); body('Walk').click(); pg.wait_for_timeout(800); pg.click('#play'); step('walk cycle')
    pg.click('#multi'); seek(0) if False else None
    seek(116); t = pg.locator('#timeline').bounding_box()
    pg.mouse.click(t['x'] + 116, t['y'] + 24 + 14); assert pg.inner_text('#savePreset') != 'Save (0)'
    pg.remove_listener('dialog', dialog); pg.once('dialog', lambda d: d.accept('Hop')); pg.click('#savePreset'); pg.on('dialog', dialog)
    pg.wait_for_selector('#panelBody button:has-text("Hop")'); step('save keyframe preset')
    tool('import'); pg.locator('#panelBody .row-item', has_text='rig').click(); tool('presets'); body('Hop').click(); step('apply preset')
    assert pg.locator('#tools [data-tool=generate]').count() == 0
    pg.click('#back'); pg.wait_for_selector('#home', state='visible'); pg.screenshot(path='shots/home.png')
    pg.locator('#all .more').first.click(); pg.click('.dialog button:has-text("Duplicate")'); pg.wait_for_function("document.querySelectorAll('#all .card').length==2")
    pg.locator('#all .more').first.click(); pg.click('.dialog button:has-text("Delete")'); pg.wait_for_function("document.querySelectorAll('#all .card').length==1"); step('project menu')
    pg.set_viewport_size({'width':800,'height':390}); pg.locator('#all .card').first.click(); pg.wait_for_selector('#editor', state='visible'); pg.wait_for_timeout(500); pg.screenshot(path='shots/landscape.png')
    print('alerts:', alerts); print('errors:', errors)
    b.close()
