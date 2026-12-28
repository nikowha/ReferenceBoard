"""Essai complet dans Chromium avec un faux Dropbox partagé par deux « appareils ».
Lancer : python3 tests/e2e.py  (pip install playwright pillow)"""
import hashlib, http.server, io, json, os, re, threading, functools
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'tests', 'out'); os.makedirs(OUT, exist_ok=True)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_port}/'

class Dropbox:
    files, n, calls, account = {}, 0, [], 'compte1'
    def handle(s, route):
        rq = route.request; cors = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*'}
        if rq.method == 'OPTIONS': return route.fulfill(status=200, headers=cors)
        path = re.sub(r'https://[^/]+', '', rq.url); s.calls.append(path)
        J = lambda o, st=200: route.fulfill(status=st, headers=cors, content_type='application/json', body=json.dumps(o))
        meta = lambda p: {'.tag': 'file', 'name': p.split('/')[-1], 'rev': s.files[p][0]}
        if path == '/oauth2/token':
            assert 'code_verifier' in rq.post_data or 'refresh_token' in rq.post_data
            return J({'access_token': 'A', 'expires_in': 14400, 'refresh_token': 'R', 'account_id': s.account})
        assert rq.headers['authorization'] == 'Bearer A'
        if path == '/2/files/list_folder':
            d = rq.post_data_json['path'] + '/'
            e = [meta(p) for p in s.files if p.startswith(d)]
            return J({'entries': e, 'has_more': False, 'cursor': ''}) if e else J({'error_summary': 'path/not_found/'}, 409)
        if path == '/2/files/delete_v2':
            s.files.pop(rq.post_data_json['path'], None); return J({})
        arg = json.loads(rq.headers['dropbox-api-arg'])
        if path == '/2/files/download':
            p = arg['path']
            f = next((v for v in s.files.values() if 'rev:' + v[0] == p), None) if p.startswith('rev:') else s.files.get(p)
            if not f: return J({'error_summary': 'path/not_found/'}, 409)
            return route.fulfill(status=200, headers=cors, content_type='application/octet-stream', body=f[1])
        if path == '/2/files/upload':
            p, m, cur = arg['path'], arg['mode'], s.files.get(arg['path'])
            if (m == 'add' and cur) or (isinstance(m, dict) and (not cur or cur[0] != m['update'])): return J({'error_summary': 'path/conflict/file/'}, 409)
            s.n += 1; s.files[p] = (f'{s.n:09x}', rq.post_data_buffer or b''); return J(meta(p))
        raise AssertionError(path)
    def board(s): return json.loads(next(v[1] for k, v in s.files.items() if k.startswith('/boards/')))
box = Dropbox()

def pic(name, w, h, c):
    im = Image.new('RGB', (w, h), c); d = ImageDraw.Draw(im)
    for k in range(12): d.ellipse([w*k/12, h*(k % 5)/6, w*k/12+w/7, h*(k % 5)/6+w/7], fill=tuple(min(255, x+15*k) for x in c))
    d.rectangle([0, 0, w/10, h/10], fill='red'); b = io.BytesIO(); im.save(b, 'JPEG', quality=92)
    return {'name': name, 'mimeType': 'image/jpeg', 'buffer': b.getvalue()}
PICS = [pic('roche_1.jpg', 3000, 2000, (70, 60, 55)), pic('roche_2.jpg', 1600, 2400, (90, 80, 70)), pic('ciel_1.jpg', 2400, 1200, (60, 100, 160)), pic('ciel_2.jpg', 1500, 1500, (90, 130, 180)), pic('mousse.jpg', 1200, 900, (60, 110, 60))]

errors = []
def device(b, **o):
    c = b.new_context(service_workers='block', locale='fr-FR', **{'viewport': {'width': 1280, 'height': 800}, **o})
    c.route(re.compile(r'https://(api|content)\.dropboxapi\.com/'), box.handle)
    c.add_init_script("if(!localStorage['rb.refresh']){localStorage['rb.refresh']='R';localStorage['rb.appKey']='abcdefghijkl123'}")
    p = c.new_page(); p.on('pageerror', lambda e: errors.append(str(e)))
    p.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load' not in m.text else None)
    p.goto(URL); p.wait_for_selector('#home:not([hidden])'); return c, p
def js(p, code): return p.evaluate("async()=>{const W=await import('./js/view.js'),S=await import('./js/store.js'),Y=await import('./js/sync.js'),D=await import('./js/db.js'),G=await import('./js/geom.js');" + code + "}")
def until(p, code, t=15000):
    # Attente explicite : wait_for_function n'attend pas le résultat d'une fonction async.
    for _ in range(t // 100):
        if js(p, 'return ' + code): return
        p.wait_for_timeout(100)
    raise AssertionError('jamais vrai : ' + code)
def sync(p): js(p, "await Y.sync(); await Y.sync()"); until(p, "Y.status.state=='ok'")
items = lambda p: js(p, "return Object.values(W.V.rec.doc.items)")
def at(p, name): return js(p, f"const i=Object.values(W.V.rec.doc.items).find(i=>i.a.name=='{name}'),c=W.V.cam,r=document.getElementById('board').getBoundingClientRect();return [i.x*c.z+c.x+r.x,i.y*c.z+c.y+r.y]")
def tool(p, label): p.click(f"#tools button:has-text('{label}')")
def drag(p, a, b):
    p.mouse.move(*a); p.mouse.down(); p.mouse.move((a[0]+b[0])/2, (a[1]+b[1])/2, steps=3); p.mouse.move(*b, steps=3); p.mouse.up()
def ok(t): print('ok  ', t)

with sync_playwright() as pw:
    b = pw.chromium.launch()
    # ---- appareil A : création, images, groupe
    ca, A = device(b)
    A.click('#new'); A.fill('#dlg input', 'Islande'); A.keyboard.press('Enter'); A.wait_for_selector('#editor:not([hidden])')
    A.set_input_files('#files', PICS[:4]); until(A, "Object.keys(W.V.rec.doc.items).length==4")
    A.wait_for_timeout(600); ok('import de 4 images')
    A.keyboard.press('Escape')
    A.mouse.click(*at(A, 'roche_1.jpg')); A.keyboard.down('Shift'); A.mouse.click(*at(A, 'roche_2.jpg')); A.keyboard.up('Shift')
    A.keyboard.press('g'); A.fill('#dlg input[type=text]', 'Roche'); A.click("#dlg [data-c='#f2762e']"); A.keyboard.press('Tab'); A.click("#dlg .btn.main")
    g = js(A, "return Object.values(W.V.rec.doc.groups)"); assert len(g) == 1 and g[0]['color'] == '#f2762e', g
    before = {i['id']: i for i in items(A)}
    A.wait_for_timeout(300); f = js(A, "const m=W.members(W.V.group).map(i=>W.V.rec.doc.items[i]),b=G.bbox(m),c=W.V.cam,r=document.getElementById('board').getBoundingClientRect();return [b.x*c.z+c.x+r.x,b.y*c.z+c.y+r.y]")
    drag(A, (f[0]+5, f[1]-26), (f[0]-75, f[1]+34))
    moved = {i['a']['name']: (i['x']-before[i['id']]['x'], i['y']-before[i['id']]['y']) for i in items(A)}
    assert moved['ciel_1.jpg'] == (0, 0) and moved['roche_1.jpg'][0] < 0 and all(abs(x-y) < 1e-6 for x, y in zip(moved['roche_1.jpg'], moved['roche_2.jpg'])), moved
    ok('déplacer le cadre déplace ses images, pas les autres')
    A.keyboard.press('Control+z'); assert {i['id']: i['x'] for i in items(A)} == {k: v['x'] for k, v in before.items()}; A.keyboard.press('Control+y'); ok('annuler / rétablir')
    # nom identique = même groupe
    A.keyboard.press('Escape'); A.mouse.click(*at(A, 'ciel_1.jpg')); A.keyboard.press('g'); A.fill('#dlg input[type=text]', 'roche'); A.click('#dlg .btn.main')
    assert js(A, "return Object.keys(W.V.rec.doc.groups).length") == 1 and js(A, "return W.members(W.V.group).length") == 3; ok('même nom : rejoint le groupe existant')
    A.keyboard.press('Control+z')
    # recadrage + rotation
    A.keyboard.press('Escape'); A.mouse.click(*at(A, 'ciel_2.jpg')); A.keyboard.press('f'); A.wait_for_timeout(700)
    js(A, "W.V.edit=true"); A.keyboard.press('c'); A.wait_for_timeout(200)
    q = js(A, "const i=W.selected()[0],c=W.V.cam,r=document.getElementById('board').getBoundingClientRect(),k=G.corners(i)[0];return [k.x*c.z+c.x+r.x,k.y*c.z+c.y+r.y,i.a.w*i.s*c.z]")
    drag(A, q[:2], (q[0]+q[2]*.25, q[1]+q[2]*.25)); A.screenshot(path=OUT+'/recadrage.png'); A.keyboard.press('Enter')
    js(A, "W.V.edit=true"); A.keyboard.press('r'); i = next(i for i in items(A) if i['a']['name'] == 'ciel_2.jpg')
    assert abs(i['crop']['w']-.75) < .02 and abs(i['rot']-1.5708) < .001, i; ok('recadrage et rotation')
    lv = js(A, "const I=await import('./js/images.js');return I.levelFor({w:3000,h2:2000},2000)"); assert lv == 2048
    A.keyboard.press('Escape'); A.keyboard.press('f'); A.wait_for_timeout(500); A.screenshot(path=OUT+'/bureau.png')
    sync(A); names = sorted(k.split('/')[1] for k in box.files); assert names.count('images') == 4 and names.count('thumbs') == 4 and names.count('boards') == 1; ok('envoi vers Dropbox')

    # ---- appareil B : miniatures d'abord, HD à la demande
    cb, B = device(b); B.wait_for_selector('.card'); sync(B); box.calls.clear()
    B.click('.card .open'); B.wait_for_timeout(1500)
    n = js(B, "return [(await D.keys('thumbs')).length,(await D.keys('hd')).length]"); assert n == [4, 0], n
    B.mouse.dblclick(*at(B, 'roche_1.jpg')); until(B, "(await D.keys('hd')).length>=1"); B.wait_for_timeout(500)
    assert 1 <= js(B, "return (await D.keys('hd')).length") < 4; ok('miniatures au départ, HD chargée au zoom pour les seules images visibles')
    # hors ligne complet
    B.click("#bar [title='Mode hors ligne']"); B.click("#dlg .btn.main"); B.wait_for_selector('text=Toutes les images HD sont sur cet appareil')
    assert js(B, "return (await D.keys('hd')).length") == 4; B.click("#dlg :text('Fermer')"); ok('mode hors ligne : board complet en HD')

    # A supprime, déplace, ajoute ; B ne bouge pas tout seul
    A.keyboard.press('Escape'); A.mouse.click(*at(A, 'ciel_1.jpg')); A.keyboard.press('Delete')
    A.set_input_files('#files', PICS[4:]); until(A, "Object.values(W.V.rec.doc.items).some(i=>i.a.name=='mousse.jpg')"); sync(A)
    sync(B); assert len(items(B)) == 4 and not any(i['a']['name'] == 'mousse.jpg' for i in items(B))
    B.click("#bar [title='Mode hors ligne']"); B.wait_for_selector('#dlg[open]'); t = B.inner_text('#dlg'); assert '1 nouvelle image' in t and '1 image supprimée' in t, t
    B.screenshot(path=OUT+'/hors-ligne.png')
    B.click("text=Ajouter les nouveautés"); B.wait_for_selector('text=Nouveaux éléments ajoutés')
    assert sorted(i['a']['name'] for i in items(B)) == ['ciel_1.jpg', 'ciel_2.jpg', 'mousse.jpg', 'roche_1.jpg', 'roche_2.jpg']
    B.click("#dlg :text('Fermer')"); B.keyboard.press('Escape'); B.keyboard.press('f'); B.wait_for_timeout(300); B.mouse.click(*at(B, 'mousse.jpg')); assert js(B, "return W.selected().map(i=>i.a.name)") == ['mousse.jpg']; js(B, "W.V.edit=true"); B.keyboard.press('r'); sync(B)
    c = [i['a']['name'] for i in box.board()['items'].values()]; assert 'ciel_1.jpg' not in c and len(c) == 4, c
    ok('nouveautés seulement : la suppression est ignorée ici et pas annulée dans le cloud')
    sync(A); assert abs(next(i for i in items(A) if i['a']['name'] == 'mousse.jpg')['rot']) > 1; ok('modification faite sur B reçue sur A')
    B.click("#bar [title='Mode hors ligne']"); B.click('text=Tout resynchroniser'); B.wait_for_selector('text=Copie identique au cloud.')
    B.wait_for_timeout(300); assert sorted(i['id'] for i in items(B)) == sorted(box.board()['items']); assert js(B, "return (await D.keys('hd')).length") >= 4; ok('resynchronisation complète : suppressions appliquées')
    B.click("#dlg :text('Fermer')")

    # B sans réseau : édite, recharge les données, puis renvoie
    cb.set_offline(True); B.keyboard.press('Escape'); B.mouse.click(*at(B, 'roche_2.jpg')); js(B, "W.V.edit=true"); B.keyboard.press('h'); B.wait_for_timeout(400)
    A.mouse.click(*at(A, 'ciel_2.jpg')); js(A, "W.V.edit=true"); A.keyboard.press('h'); sync(A)
    cb.set_offline(False); sync(B); sync(A)
    fl = {i['a']['name']: i['flip'] for i in box.board()['items'].values()}; assert fl['roche_2.jpg'] and fl['ciel_2.jpg'], fl
    assert {i['a']['name']: i['flip'] for i in items(A)} == fl; ok('modifications simultanées fusionnées')
    # suppression du board
    B.click("#bar [title='Tous les boards']")
    A.click("#bar [title='Tous les boards']"); A.wait_for_timeout(400); A.screenshot(path=OUT+'/accueil.png')
    A.click('.card .more'); A.click('#dlg >> text=Supprimer…'); A.click('#dlg .btn.main'); sync(A); assert not any(k.startswith('/boards') for k in box.files)
    sync(B); assert 'Supprimé du cloud' in B.inner_text('#list'); ok('board supprimé ailleurs : la copie hors ligne reste')
    ca.close(); cb.close()

    # ---- tactile façon iPad
    box.files.clear()
    ct, T = device(b, viewport={'width': 1032, 'height': 1376}, has_touch=True, device_scale_factor=2)
    js(T, "location.hash='#/b/'+(await S.createBoard('iPad')).id"); T.wait_for_selector('#editor:not([hidden])')
    T.set_input_files('#files', PICS); until(T, "Object.keys(W.V.rec.doc.items).length==5"); T.wait_for_timeout(700)
    cdp = ct.new_cdp_session(T)
    def touch(kind, *pts): cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': k} for k, (x, y) in enumerate(pts)]})
    def swipe(a, d):
        touch('touchStart', a); [touch('touchMove', (a[0]+d[0]*k/5, a[1]+d[1]*k/5)) for k in range(1, 6)]; touch('touchEnd')
    js(T, "W.select([])"); p0 = items(T); x = at(T, 'mousse.jpg'); swipe(x, (60, 40)); assert items(T) == p0; y = at(T, 'mousse.jpg'); assert abs(y[0]-x[0]-60) < 1, (x, y); ok('doigt sur image non sélectionnée : déplace la vue')
    T.touchscreen.tap(*y); swipe(y, (60, 40)); assert items(T) != p0; ok('doigt sur image sélectionnée : déplace l’image')
    z = js(T, "return W.V.cam.z"); touch('touchStart', (400, 600), (600, 600)); touch('touchMove', (300, 600), (700, 600)); touch('touchEnd'); assert abs(js(T, "return W.V.cam.z")/z-2) < .01; ok('pincer pour zoomer')
    # sans mode édition : déplacer seulement ; avec : poignées
    js(T, "W.select([Object.values(W.V.rec.doc.items).find(i=>i.a.name=='ciel_1.jpg').id]);W.fit()"); T.wait_for_timeout(300)
    one = lambda: next(i for i in items(T) if i['a']['name'] == 'ciel_1.jpg')
    corner = lambda: js(T, "const i=W.selected()[0],c=W.V.cam,r=document.getElementById('board').getBoundingClientRect(),k=G.corners(i)[2];return [k.x*c.z+c.x+r.x-3,k.y*c.z+c.y+r.y-3]")
    assert not T.is_visible('#tools >> text=Tourner'); o0 = one(); swipe(corner(), (50, 30)); o1 = one(); assert o1['s'] == o0['s'] and o1['x'] != o0['x']
    T.screenshot(path=OUT+'/normal.png'); T.click('#pick >> text=Éditer'); T.wait_for_timeout(200); T.screenshot(path=OUT+'/edition.png')
    swipe(corner(), (50, 30)); assert one()['s'] > o1['s']; T.click('#tools >> text=Tourner'); assert abs(one()['rot']) > 1
    T.click('#pick .end'); assert not T.is_visible('#tools >> text=Tourner'); js(T, "S.undo(W.V.rec);S.undo(W.V.rec);S.undo(W.V.rec)"); ok('mode édition : redimensionner et tourner, sinon déplacer seulement')
    # mode sélection : une à une, puis cadre parti d'une image
    js(T, "W.select([]);W.fit()"); T.wait_for_timeout(300); T.click('#pick >> text=Sélectionner'); n = lambda: js(T, "return W.V.sel.size"); p1 = items(T)
    T.touchscreen.tap(*at(T, 'roche_1.jpg')); T.touchscreen.tap(*at(T, 'mousse.jpg')); assert n() == 2
    T.screenshot(path=OUT+'/selection.png'); T.touchscreen.tap(*at(T, 'mousse.jpg')); assert n() == 2; T.click('#pick >> text=Remove'); T.touchscreen.tap(*at(T, 'mousse.jpg')); assert n() == 1; T.click('#pick >> text=Add'); ok('mode sélection : Add et Remove un par un')
    a, c = at(T, 'ciel_1.jpg'), at(T, 'ciel_2.jpg'); swipe(a, (c[0]-a[0], c[1]-a[1])); assert n() >= 3 and items(T) == p1, n(); ok('mode sélection : cadre, sans rien déplacer')
    T.screenshot(path=OUT+'/selection.png'); T.click('#pick >> text=Tout'); assert n() == 5
    swipe(a, (60, 60)); assert items(T) == p1 and n() == 5; ok('mode sélection : glisser une image choisie ne la déplace pas')
    T.click('#pick >> text=Remove'); swipe(a, (c[0]-a[0], c[1]-a[1])); assert n() == 3 and items(T) == p1, n(); ok('mode sélection : Remove par cadre, sans rien déplacer')
    T.click('#pick >> text=Tout'); T.click('#pick .end'); assert n() == 5 and not js(T, "return W.V.multi"); T.wait_for_timeout(200); T.screenshot(path=OUT+'/apres.png'); swipe(at(T, 'ciel_1.jpg'), (20, 20)); assert items(T) != p1; js(T, "S.undo(W.V.rec)"); ok('mode quitté : la sélection se déplace à nouveau')
    js(T, "W.select(Object.keys(W.V.rec.doc.items).slice(0,3));W.groupSelection('Volcan','#3f8efc');W.fit()"); T.wait_for_timeout(700); 
    js(T, "W.select(Object.keys(W.V.rec.doc.items).slice(3));W.groupSelection('Ciel','#5bb85d');W.select([])")
    if not T.is_visible('#side'): T.click("#bar [title*='liste des groupes']")
    assert [x.split(chr(10))[0] for x in T.locator('#side button').all_inner_texts()] == ['Ciel', 'Volcan']
    p2 = items(T); T.click('#side >> text=Ciel'); T.wait_for_timeout(500)
    v = js(T, "const g=Object.values(W.V.rec.doc.groups).find(q=>q.name=='Ciel'),b=G.bbox(W.members(g.id).map(i=>W.V.rec.doc.items[i])),c=W.V.cam,r=document.getElementById('board').getBoundingClientRect();return [(b.x+b.w/2)*c.z+c.x-r.width/2,(b.y+b.h/2)*c.z+c.y-r.height/2,Math.max(b.w*c.z/r.width,b.h*c.z/r.height)]")
    assert abs(v[0]) < 2 and abs(v[1]) < 2 and .6 < v[2] < 1 and items(T) == p2, v; T.screenshot(path=OUT+'/ipad.png')
    w0 = T.locator('#board').bounding_box()['width']; T.click("#bar [title*='liste des groupes']"); T.wait_for_timeout(200); assert not T.is_visible('#side') and T.locator('#board').bounding_box()['width'] > w0 + 200; ok('liste des groupes : cadre la vue, se replie')
    # autre compte Dropbox : rien n'est effacé, tout est renvoyé
    sync(T); assert len(box.files) == 11, list(box.files)
    box.files.clear(); box.account = 'compte2'
    js(T, "const x=await import('./js/dropbox.js');await x.authUrl(true);await x.finish('code',true);await Y.adopt()"); sync(T)
    assert len(items(T)) == 5 and len(box.files) == 11, list(box.files); ok('changement de compte Dropbox : boards conservés et renvoyés')
    # board supprimé juste après sa création
    js(T, "const r=await S.createBoard('Bref');const p=Y.sync();await S.deleteBoard(r);await p"); sync(T); sync(T)
    assert sum(k.startswith('/boards') for k in box.files) == 1 and js(T, "return S.recs.size") == 1; ok('board supprimé pendant son premier envoi : ne revient pas')
    ct.close()

    # ---- l'interface ne zoome pas (viewport neutralisé : iOS ignore user-scalable=no)
    cz, Z = device(b, viewport={'width': 820, 'height': 1180}, has_touch=True, is_mobile=True)
    cz.route(URL, lambda r: r.fulfill(content_type='text/html', body=open(ROOT+'/index.html').read().replace(', minimum-scale=1, maximum-scale=1, user-scalable=no', '')))
    Z.reload(); Z.wait_for_selector('#home:not([hidden])'); zc = cz.new_cdp_session(Z); scale = lambda: Z.evaluate('visualViewport.scale')
    def pinch(x, y): zc.send('Input.synthesizePinchGesture', {'x': x, 'y': y, 'scaleFactor': 2.5, 'gestureSourceType': 'touch'})
    pinch(400, 700); assert scale() == 1, scale()
    js(Z, "location.hash='#/b/'+(await S.createBoard('Zoom')).id"); Z.wait_for_selector('#editor:not([hidden])')
    Z.set_input_files('#files', PICS[:2]); until(Z, "Object.keys(W.V.rec.doc.items).length==2"); Z.wait_for_timeout(500)
    pinch(400, 24); assert scale() == 1, scale(); z0 = js(Z, "return W.V.cam.z"); pinch(400, 600); assert scale() == 1 and js(Z, "return W.V.cam.z") > z0 * 1.5; cz.close(); ok('le board zoome, l’interface jamais')

    # ---- navigateur ancien : fonctions récentes absentes
    co, O = device(b, viewport={'width': 1024, 'height': 1366}, has_touch=True)
    co.add_init_script("delete AbortSignal.timeout;delete Crypto.prototype.randomUUID;delete HTMLDialogElement.prototype.showModal;delete Navigator.prototype.locks;delete Navigator.prototype.storage;const c=window.createImageBitmap;window.createImageBitmap=(x,o)=>o?Promise.reject(new TypeError()):c(x)")
    O.reload(); O.wait_for_selector('#home:not([hidden])'); O.click('#new'); O.fill('#dlg input', 'Ancien'); O.keyboard.press('Enter'); O.wait_for_selector('#editor:not([hidden])')
    O.set_input_files('#files', PICS[:2]); until(O, "Object.keys(W.V.rec.doc.items).length==2"); O.wait_for_timeout(600)
    O.click('#tools >> text=Grouper'); O.fill('#dlg input[type=text]', 'G'); O.click('#dlg .btn.main'); assert js(O, "return Object.keys(W.V.rec.doc.groups).length") == 1
    O.screenshot(path=OUT+'/ancien.png'); co.close(); ok('navigateur ancien : démarrage, import, groupe')
    # fichier manquant : message clair au lieu d'une page vide
    cx = b.new_context(service_workers='block'); X = cx.new_page(); X.route('**/js/view.js', lambda r: r.abort()); X.goto(URL); X.wait_for_selector('#boot button'); X.screenshot(path=OUT+'/secours.png'); cx.close(); ok('démarrage raté : écran de secours')

    # ---- PWA : relance sans réseau
    cp = b.new_context(); P = cp.new_page(); P.goto(URL); P.evaluate("navigator.serviceWorker.ready"); P.wait_for_timeout(800)
    P.click('#new'); P.fill('#dlg input', 'Local'); P.keyboard.press('Enter'); P.wait_for_selector('#editor:not([hidden])'); P.wait_for_timeout(400)
    cp.set_offline(True); srv.shutdown(); P.reload(); P.wait_for_selector('#editor:not([hidden])'); assert 'Local' in P.inner_text('#bar'); ok('l’app se relance sans réseau, board conservé')
    P2 = cp.new_page(); P2.goto(URL); P2.wait_for_selector('.card'); P.wait_for_selector('#paused'); P.click('#paused button'); P.wait_for_selector('#editor:not([hidden])'); P2.wait_for_selector('#paused'); ok('second onglet : prend la main, l’autre se met en pause')
    b.close()
assert not errors, errors
print('TOUT EST BON')
