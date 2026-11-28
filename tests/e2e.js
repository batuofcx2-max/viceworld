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

		console.log(`\nSONUC: ${passed} adım geçti`);
	} finally {
		await browser.close();
	}
})().catch((error) => {
	console.error(`[KALDI] ${error.stack || error.message}`);
	process.exit(1);
});
