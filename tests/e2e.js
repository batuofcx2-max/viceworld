// Oyunu gerçek bir tarayıcıda (başsız Chromium) çoklu dokunuşla sınar.
//   PLAYWRIGHT_PATH=/yol/playwright node tests/e2e.js [ekran-görüntüsü-klasörü]
'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const page_url = pathToFileURL(process.env.GAME_PAGE || path.join(__dirname, '..', 'app', 'assets', 'index.html')).href;
const shots = process.argv[2] || path.join(__dirname, '..', 'build', 'shots');
fs.mkdirSync(shots, { recursive: true });

let passed = 0;
async function step(name, body) {
	const started = Date.now();
	await body();
	passed++;
	console.log(`[GECTI] ${name} (${((Date.now() - started) / 1000).toFixed(1)} sn)`);
}

async function open(browser, options = {}) {
	const context = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: options.scale || 1, hasTouch: true, isMobile: true });
	if (options.init) await context.addInitScript(options.init);
	const page = await context.newPage();
	const logs = [];
	const errors = [];
	page.on('console', (m) => {
		logs.push(m.text());
		if (m.type() === 'error') errors.push(m.text());
	});
	page.on('pageerror', (e) => errors.push(e.message));
	await page.goto(page_url);
	const cdp = await context.newCDPSession(page);
	const fingers = new Map();
	const send = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: Array.from(fingers.values()) });
	const touch = {
		async down(id, x, y) {
			fingers.set(id, { id, x, y });
			await send('touchStart');
		},
		async move(id, x, y) {
			fingers.set(id, { id, x, y });
			await send('touchMove');
		},
		// touchEnd yalnızca verilen parmağı kaldırır; diğerleri basılı kalır.
		async up(id) {
			const point = fingers.get(id);
			assert.ok(point, `parmak ${id} basılı değil`);
			fingers.delete(id);
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [point] });
		},
		async tap(x, y) {
			await this.down(9, x, y);
			await this.up(9);
		},
	};
	const waitLog = async (pattern, timeout = 30000, from = 0) => {
		const end = Date.now() + timeout;
		while (Date.now() < end) {
			const found = logs.slice(from).find((line) => pattern.test(line));
			if (found) return found;
			await page.waitForTimeout(100);
		}
		throw new Error(`log gelmedi: ${pattern}\n${logs.slice(-15).join('\n')}`);
	};
	// Oyunun bildirdiği fiziksel piksel konumlarını CSS pikseline çevirir.
	const points = async (pattern, from = 0) => {
		const line = await waitLog(pattern, 30000, from);
		const ratio = await page.evaluate(() => window.devicePixelRatio);
		const out = {};
		for (const [, name, x, y] of line.matchAll(/(\w+)=(\d+),(\d+)/g)) out[name] = { x: x / ratio, y: y / ratio };
		const radius = /radius=(\d+)/.exec(line);
		if (radius) out.radius = radius[1] / ratio;
		return out;
	};
	const state = () => page.evaluate(() => {
		const s = window.ViceGame.session;
		return {
			flow: s.flow, inCar: s.inCar, money: s.money, hero: s.hero && { ...s.hero }, car: s.car && { ...s.car },
			pointers: s.router.pointers.size, held: ['gas', 'brake', 'jump'].filter((n) => s.router.held(n)), steer: s.router.steerAxis(),
		};
	});
	return { context, page, logs, errors, touch, waitLog, points, state };
}

(async () => {
	const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
	try {
		const game = await open(browser);
		const { page, touch, waitLog, points, state, logs, errors } = game;
		let controls;

		await step('ana menü açılır, kayıt yokken DEVAM ET gizlidir', async () => {
			await waitLog(/MainMenuShown hasSave=0/);
			await page.waitForTimeout(800);
			await page.screenshot({ path: path.join(shots, '1-menu.png') });
			assert.ok(await page.isHidden('#b-continue'));
			assert.ok(await page.isHidden('#b-quit'), 'tarayıcıda ÇIKIŞ gizli olmalı');
		});

		await step('dokunarak YENİ OYUN', async () => {
			const menu = await points(/MenuButtons main/);
			await touch.tap(menu.new.x, menu.new.y);
			await waitLog(/SessionStarted continue=0/);
			controls = await points(/Controls stick=/);
			await page.waitForTimeout(600);
			await page.screenshot({ path: path.join(shots, '2-baslangic.png') });
		});

		await step('kamera sağ parmakla döner', async () => {
			const before = await page.evaluate(() => window.ViceGame.session.camera.yaw);
			await touch.down(2, 520, 150);
			await touch.move(2, 560, 150);
			await page.waitForTimeout(400);
			await touch.up(2);
			const after = await page.evaluate(() => window.ViceGame.session.camera.yaw);
			assert.ok(after - before > 10 && after - before < 25, `${before} -> ${after}`);
			await touch.down(2, 560, 150);
			await touch.move(2, 520, 150);
			await page.waitForTimeout(400);
			await touch.up(2);
		});

		await step('sol çubukla arabaya yürünür ve BİN görünür', async () => {
			const from = logs.length;
			await touch.down(1, controls.stick.x, controls.stick.y);
			await touch.move(1, controls.stick.x, controls.stick.y - controls.radius);
			await waitLog(/Interaction BİN/, 60000, from);
			await touch.up(1);
			const now = await state();
			assert.ok(now.hero.x > -900, `${now.hero.x}`);
			assert.strictEqual(now.pointers, 0);
			await page.screenshot({ path: path.join(shots, '3-bin.png') });
		});

		await step('BİN ile araca binilir', async () => {
			await touch.tap(controls.interact.x, controls.interact.y);
			await waitLog(/EnteredVehicle/);
			await page.waitForTimeout(500);
			assert.ok((await state()).inCar);
		});

		await step('aynı anda gaz ve direksiyon: araç ilerler ve döner', async () => {
			const before = (await state()).car;
			await touch.down(3, controls.gas.x, controls.gas.y);
			await touch.down(1, controls.stick.x, controls.stick.y);
			await touch.move(1, controls.stick.x + controls.radius * 0.35, controls.stick.y);
			const during = await state();
			assert.strictEqual(during.pointers, 2);
			assert.deepStrictEqual(during.held, ['gas']);
			assert.ok(during.steer > 0.05, `${during.steer}`);
			await page.waitForTimeout(2500);
			await page.screenshot({ path: path.join(shots, '4-surus.png') });
			await touch.up(1);
			const one = await state();
			assert.strictEqual(one.pointers, 1, 'direksiyon parmağı kalktı, gaz basılı kalmalı');
			assert.deepStrictEqual(one.held, ['gas']);
			assert.strictEqual(one.steer, 0);
			assert.ok(Math.hypot(one.car.x - before.x, one.car.y - before.y) > 150, 'araç ilerlemedi');
			assert.ok(Math.abs(one.car.yaw - before.yaw) > 3, `araç dönmedi ${before.yaw} -> ${one.car.yaw}`);
			await touch.up(3);
			const none = await state();
			assert.strictEqual(none.pointers, 0);
			assert.deepStrictEqual(none.held, []);
		});

		await step('kamera düğmesi sürücü görünümüne geçer', async () => {
			await touch.tap(controls.camera.x, controls.camera.y);
			await page.waitForTimeout(600);
			assert.strictEqual(await page.evaluate(() => window.ViceGame.session.camera.mode), 1);
			await page.screenshot({ path: path.join(shots, '5-surucu.png') });
			await touch.tap(controls.camera.x, controls.camera.y);
		});

		let saved;
		await step('duraklat: kayıt yapılır, oyun donar', async () => {
			const from = logs.length;
			await touch.tap(controls.pause.x, controls.pause.y);
			await waitLog(/Saved money=0 inCar=1/, 20000, from);
			saved = await state();
			assert.strictEqual(saved.flow, 'paused');
			await page.waitForTimeout(700);
			const later = await state();
			assert.strictEqual(later.car.x, saved.car.x);
			await page.screenshot({ path: path.join(shots, '6-duraklat.png') });
		});

		await step('kaydet ve ana menü, sayfayı yeniden aç, DEVAM ET', async () => {
			let from = logs.length;
			const menu = await points(/MenuButtons pause/);
			await touch.tap(menu.main.x, menu.main.y);
			await waitLog(/MainMenuShown hasSave=1/, 20000, from);
			from = logs.length;
			await page.reload();
			await waitLog(/MainMenuShown hasSave=1/, 20000, from);
			const main = await points(/MenuButtons main/, from);
			assert.ok(main.continue && main.new);
			await touch.tap(main.new.x, main.new.y);
			assert.strictEqual(await page.textContent('#b-new'), 'KAYIT SİLİNECEK - ONAYLA');
			assert.strictEqual((await state()).flow, 'menu');
			await touch.tap(main.continue.x, main.continue.y);
			await waitLog(/SessionStarted continue=1/, 20000, from);
			const loaded = await state();
			assert.ok(loaded.inCar);
			assert.ok(Math.hypot(loaded.car.x - saved.car.x, loaded.car.y - saved.car.y) < 2);
		});

		await step('gaz basılıyken duraklatılır ve menü düğmesi diğer parmakla çalışır', async () => {
			let from = logs.length;
			await touch.down(3, controls.gas.x, controls.gas.y);
			await touch.tap(controls.pause.x, controls.pause.y);
			const menu = await points(/MenuButtons pause/, from);
			assert.strictEqual((await state()).flow, 'paused');
			from = logs.length;
			await touch.tap(menu.save.x, menu.save.y);
			await waitLog(/Saved money=0/, 20000, from);
			await touch.tap(menu.resume.x, menu.resume.y);
			await page.waitForTimeout(500);
			const now = await state();
			assert.strictEqual(now.flow, 'playing');
			assert.deepStrictEqual(now.held, [], 'duraklatma basılı düğmeleri bırakmalı');
			await touch.up(3);
		});

		await step('geri tuşu ve arka plana alma duraklatır', async () => {
			assert.strictEqual(await page.evaluate(() => window.ViceGame.onBack()), true);
			assert.strictEqual((await state()).flow, 'paused');
			assert.strictEqual(await page.evaluate(() => window.ViceGame.onBack()), true);
			assert.strictEqual((await state()).flow, 'playing');
			await page.evaluate(() => window.ViceGame.onHostPause());
			assert.strictEqual((await state()).flow, 'paused');
		});

		await step('tarayıcı hatası yok', async () => {
			assert.deepStrictEqual(errors, []);
			assert.ok(!logs.some((line) => line.includes('ScriptError')));
		});
		await game.context.close();

		await step('dikey ekranda oyun yan çevrilir ve dokunuşlar doğru eşlenir', async () => {
			const tall = await open(browser);
			await tall.page.setViewportSize({ width: 390, height: 844 });
			await tall.waitLog(/Ready/);
			await tall.page.waitForTimeout(500);
			const from = tall.logs.length;
			await tall.page.setViewportSize({ width: 391, height: 844 });
			const menu = await tall.points(/MenuButtons main/, from);
			await tall.touch.tap(menu.new.x, menu.new.y);
			await tall.waitLog(/SessionStarted/);
			const c = await tall.points(/Controls stick=/);
			// Yan çevrilmiş ekranda oyunun "yukarısı" fiziksel ekranın sağıdır.
			await tall.touch.down(1, c.stick.x, c.stick.y);
			await tall.touch.move(1, c.stick.x + c.radius, c.stick.y);
			await tall.waitLog(/Interaction BİN/, 60000);
			await tall.touch.up(1);
			await tall.page.screenshot({ path: path.join(shots, '7-dikey.png') });
			assert.deepStrictEqual(tall.errors, []);
			await tall.context.close();
		});

		await step('Android köprüsü: kayıt köprüden geçer, ÇIKIŞ görünür', async () => {
			const bridged = await open(browser, {
				init: () => {
					window.__bridge = { data: '', saves: 0, quit: 0 };
					window.ViceAndroid = {
						load: () => window.__bridge.data,
						save: (text) => { window.__bridge.data = text; window.__bridge.saves++; return true; },
						quit: () => { window.__bridge.quit++; },
						version: () => '9.9.9-test',
					};
				},
			});
			await bridged.waitLog(/MainMenuShown hasSave=0/);
			assert.ok(await bridged.page.isVisible('#b-quit'));
			assert.match(await bridged.page.textContent('#menu-version'), /9\.9\.9-test/);
			assert.strictEqual(await bridged.page.evaluate(() => window.ViceGame.onBack()), false);
			const menu = await bridged.points(/MenuButtons main/);
			await bridged.touch.tap(menu.quit.x, menu.quit.y);
			await bridged.touch.tap(menu.new.x, menu.new.y);
			await bridged.waitLog(/Saved money=0/);
			const result = await bridged.page.evaluate(() => window.__bridge);
			assert.ok(result.saves >= 1 && result.quit === 1 && result.data.includes('"version":1'));
			assert.deepStrictEqual(bridged.errors, []);
			await bridged.context.close();
		});

		await step('yüksek çözünürlükte ekran görüntüsü', async () => {
			const sharp = await open(browser, { scale: 2 });
			await sharp.waitLog(/MainMenuShown/);
			await sharp.page.waitForTimeout(1200);
			await sharp.page.screenshot({ path: path.join(shots, '8-menu-hd.png') });
			const menu = await sharp.points(/MenuButtons main/);
			await sharp.touch.tap(menu.new.x, menu.new.y);
			await sharp.waitLog(/SessionStarted/);
			await sharp.page.evaluate(() => {
				const s = window.ViceGame.session;
				s.hero.x = -2900;
				s.hero.y = -3700;
				s.camera.x = s.hero.x;
				s.camera.y = s.hero.y;
				s.camera.yaw = 180;
				s.toast = null;
			});
			await sharp.page.waitForTimeout(2500);
			await sharp.page.screenshot({ path: path.join(shots, '9-gorev-isareti-hd.png') });
			await sharp.context.close();
		});

		// ---------------------------------------------------------------- Aşama 2
		const city = await open(browser);
		let pad;
		await step('yeni oyunda trafik ve yayalar oluşur ve ekranda çizilir', async () => {
			await city.waitLog(/MainMenuShown/);
			const menu = await city.points(/MenuButtons main/);
			assert.ok(menu.music && menu.sfx, 'ses düğmeleri');
			await city.touch.tap(menu.new.x, menu.new.y);
			await city.waitLog(/SessionStarted continue=0/);
			pad = await city.points(/Controls stick=/);
			await city.waitLog(/Npc cars=1\d peds=2\d police=0 level=2/);
			// Kavşak kenarına konulup çevre çizdirilir.
			await city.page.evaluate(() => {
				const s = window.ViceGame.session;
				Object.assign(s.hero, { x: -950, y: -8350 });
				Object.assign(s.camera, { x: -950, y: -8350, yaw: 50, pitch: -8 });
				s.traffic.populate(s.trafficContext());
			});
			await city.page.waitForFunction(() => {
				const d = window.ViceGame.drawn();
				return d && d.civils > 0 && d.peds > 0;
			}, null, { timeout: 60000 });
			const before = await city.page.evaluate(() => window.ViceGame.session.traffic.cars.map((c) => [c.id, c.x, c.y]));
			await city.page.waitForTimeout(3000);
			const moved = await city.page.evaluate((old) => window.ViceGame.session.traffic.cars.filter((c) => old.some(([id, x, y]) => id === c.id && Math.hypot(c.x - x, c.y - y) > 200)).length, before);
			assert.ok(moved >= 3, `hareket eden araç ${moved}`);
			await city.page.screenshot({ path: path.join(shots, '10-trafik.png') });
		});

		await step('mini haritaya dokunmak haritayı açar; haritada hedef koyulur ve GPS rotası görünür', async () => {
			const from = city.logs.length;
			await city.touch.tap(pad.map.x, pad.map.y);
			await city.waitLog(/MapOpened/, 20000, from);
			const line = await city.waitLog(/MapButtons .*city=/, 20000, from);
			const ratio = await city.page.evaluate(() => window.devicePixelRatio);
			const [left, top, right, bottom] = line.match(/city=(\d+),(\d+);(\d+),(\d+)/).slice(1).map((v) => v / ratio);
			assert.ok(right - left > 250 && Math.abs((right - left) - (bottom - top)) < 3, line);
			const edge = await city.page.evaluate(() => window.ViceMap.Edge);
			const at = (x, y) => [left + ((x + edge) / (edge * 2)) * (right - left), top + ((y + edge) / (edge * 2)) * (bottom - top)];
			await city.touch.tap(...at(14800, 7400));
			await city.waitLog(/Waypoint x=\d+ y=\d+/, 20000, from);
			const waypoint = await city.page.evaluate(() => window.ViceGame.session.waypoint);
			assert.ok(Math.hypot(waypoint.x - 14800, waypoint.y - 7400) < 900, JSON.stringify(waypoint));
			await city.page.waitForTimeout(600);
			await city.page.screenshot({ path: path.join(shots, '11-harita.png') });
			const buttons = await city.points(/MapButtons .*clear=/, from);
			await city.touch.tap(buttons.close.x, buttons.close.y);
			await city.waitLog(/MapClosed/, 20000, from);
			assert.strictEqual((await city.state()).flow, 'playing');
			await city.page.waitForFunction(() => /^GPS hedefi: .*(m|km)/.test(document.getElementById('m-gps').textContent), null, { timeout: 20000 });
			await city.page.waitForTimeout(600);
			await city.page.screenshot({ path: path.join(shots, '12-gps.png') });
		});

		await step('duraklatma menüsünden harita açılır, ROTAYI SİL hedefi siler, geri tuşu kapatır', async () => {
			let from = city.logs.length;
			await city.touch.tap(pad.pause.x, pad.pause.y);
			const menu = await city.points(/MenuButtons pause/, from);
			from = city.logs.length;
			await city.touch.tap(menu.map.x, menu.map.y);
			const buttons = await city.points(/MapButtons .*clear=/, from);
			await city.touch.tap(buttons.clear.x, buttons.clear.y);
			await city.waitLog(/WaypointCleared/, 20000, from);
			assert.strictEqual(await city.page.evaluate(() => window.ViceGame.session.waypoint), null);
			assert.strictEqual(await city.page.evaluate(() => window.ViceGame.onBack()), true);
			assert.strictEqual((await city.state()).flow, 'paused');
			await city.page.evaluate(() => window.ViceGame.onBack());
			assert.strictEqual((await city.state()).flow, 'playing');
		});

		await step('aranma: yıldız görünür, polis gelir, yakalanınca ceza kesilip karakola dönülür', async () => {
			const from = city.logs.length;
			await city.page.evaluate(() => {
				const s = window.ViceGame.session;
				s.money = 500;
				s.police.crime('ped', s.hero);
			});
			await city.waitLog(/Wanted level=1/, 20000, from);
			await city.page.waitForSelector('#stars', { state: 'visible' });
			assert.strictEqual(await city.page.textContent('#stars-lit'), '★');
			await city.page.waitForFunction(() => window.ViceGame.session.police.cars.length > 0, null, { timeout: 60000 });
			await city.page.waitForSelector('#meter', { state: 'visible', timeout: 90000 });
			await city.page.screenshot({ path: path.join(shots, '13-polis.png') });
			await city.waitLog(/Arrested level=1 fine=250 money=250/, 90000, from);
			await city.page.waitForSelector('#banner', { state: 'visible' });
			assert.match(await city.page.textContent('#banner-detail'), /\$ 250/);
			const hero = (await city.state()).hero;
			assert.ok(Math.hypot(hero.x - 9725, hero.y + 8300) < 300, `${hero.x},${hero.y}`);
			await city.page.waitForTimeout(500);
			await city.page.screenshot({ path: path.join(shots, '14-yakalandi.png') });
			await city.page.waitForSelector('#stars', { state: 'hidden' });
		});

		await step('ses: dokunuştan sonra çalar; MÜZİK ve SES kapatılınca susar, ayar kalıcıdır', async () => {
			await city.waitLog(/Audio state=running/);
			await city.waitLog(/Audio level=0\.\d+/);
			const loudest = () => city.page.evaluate(async () => {
				let max = 0;
				for (let i = 0; i < 20; i++) {
					max = Math.max(max, window.ViceGame.sound().level());
					await new Promise((r) => setTimeout(r, 60));
				}
				return max;
			});
			assert.ok((await loudest()) > 0.01, 'oyunda ses duyulmalı');
			let from = city.logs.length;
			await city.touch.tap(pad.pause.x, pad.pause.y);
			const menu = await city.points(/MenuButtons pause/, from);
			await city.touch.tap(menu.music.x, menu.music.y);
			await city.touch.tap(menu.sfx.x, menu.sfx.y);
			await city.waitLog(/Settings music=0 sfx=0/, 20000, from);
			assert.strictEqual(await city.page.textContent('#b-music'), 'MÜZİK: KAPALI');
			assert.strictEqual(await city.page.textContent('#b-sfx'), 'SES: KAPALI');
			await city.page.waitForTimeout(1500);
			assert.ok((await loudest()) < 0.001, 'kapalıyken sessiz olmalı');
			await city.page.screenshot({ path: path.join(shots, '15-ses-kapali.png') });
			from = city.logs.length;
			await city.page.reload();
			await city.waitLog(/MainMenuShown/, 20000, from);
			assert.strictEqual(await city.page.textContent('#b-music'), 'MÜZİK: KAPALI');
			const main = await city.points(/MenuButtons main/, from);
			await city.touch.tap(main.music.x, main.music.y);
			await city.touch.tap(main.sfx.x, main.sfx.y);
			assert.strictEqual(await city.page.textContent('#b-sfx'), 'SES: AÇIK');
			await city.page.evaluate(() => window.ViceGame.onHostPause());
			await city.page.waitForFunction(() => window.ViceGame.sound().ctx.state === 'suspended', null, { timeout: 10000 });
			await city.page.evaluate(() => window.ViceGame.onHostResume());
			await city.page.waitForFunction(() => window.ViceGame.sound().ctx.state === 'running', null, { timeout: 10000 });
		});

		await step('ses motoru: her efekt ve müzik duyulur, en yoğun anda bile kırpılma yok', async () => {
			const results = await city.page.evaluate(async () => {
				const render = async (seconds, settings, setup) => {
					const ctx = new OfflineAudioContext(1, 44100 * seconds, 44100);
					setup(new window.ViceAudio.SoundEngine(ctx, settings));
					const data = (await ctx.startRendering()).getChannelData(0);
					let peak = 0;
					let sum = 0;
					for (const v of data) {
						peak = Math.max(peak, Math.abs(v));
						sum += v * v;
					}
					return { peak, rms: Math.sqrt(sum / data.length) };
				};
				const on = { music: true, sfx: true };
				const out = {};
				for (const type of ['collision', 'horn', 'pedHit', 'pedScared', 'jump', 'step', 'door', 'missionStart', 'objective', 'missionComplete', 'missionFailed', 'wanted', 'escaped', 'arrest', 'roadblock', 'click']) {
					out[type] = await render(1.5, on, (e) => e.play({ type, impact: 1500, distance: 0, speed: 500 }, 0.05));
				}
				for (const mode of ['menu', 'cruise', 'chase']) out['music:' + mode] = await render(11, on, (e) => e.schedule(mode, 11));
				const everything = (e) => {
					e.update({ engine: { frequency: 150, gain: 0.22, tone: 1600 }, skid: 1, siren: 1, music: 'chase', duck: 1 });
					e.schedule('chase', 4);
					for (let t = 0.2; t < 3.6; t += 0.4) {
						e.play({ type: 'collision', impact: 3000, distance: 0 }, t);
						e.play({ type: 'horn', distance: 0 }, t + 0.1);
					}
				};
				out.everything = await render(4, on, everything);
				out.muted = await render(4, { music: false, sfx: false }, everything);
				return out;
			});
			const lines = [];
			for (const [name, { peak, rms }] of Object.entries(results)) {
				lines.push(`${name} tepe=${peak.toFixed(3)} rms=${rms.toFixed(4)}`);
				if (name === 'muted') assert.ok(peak < 1e-4, `sessiz değil: ${peak}`);
				else {
					assert.ok(peak > 0.02 && peak <= 1, `${name}: tepe ${peak}`);
					if (name.startsWith('music')) assert.ok(rms > 0.01, `${name}: rms ${rms}`);
				}
			}
			console.log('   ' + lines.join('\n   '));
			assert.deepStrictEqual(city.errors, []);
			assert.ok(!city.logs.some((line) => /ScriptError|AudioError|SettingsError/.test(line)));
		});
		await city.context.close();

		console.log(`\nSONUC: ${passed} adım geçti`);
	} finally {
		await browser.close();
	}
})().catch((error) => {
	console.error(`[KALDI] ${error.stack || error.message}`);
	process.exit(1);
});
