// Ses ve müzik. Tüm sesler ve müzik bu dosyadaki kodla anlık üretilir; kayıtlı veya telifli ses dosyası yoktur.
// direct(): oyun durumundan ses hedefleri (tarayıcıdan bağımsız). SoundEngine: WebAudio ile çalma.
(function (root) {
	'use strict';
	const isNode = typeof module !== 'undefined' && module.exports;
	const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
	const note = (midi) => 440 * 2 ** ((midi - 69) / 12);

	// Vites geçiş hızları (cm/sn).
	const Gears = [0, 650, 1400, 2300, 3300, 4600];
	const SirenRange = 9000;

	// state: session.audioState()
	function direct(state) {
		const out = { engine: null, skid: 0, siren: 0, music: 'menu', duck: 1 };
		if (state.flow === 'menu') return out;
		out.music = state.wanted > 0 ? 'chase' : 'cruise';
		if (state.flow !== 'playing') {
			out.duck = 0.45;
			return out;
		}
		if (state.inCar) {
			const speed = Math.abs(state.speed);
			let gear = 0;
			while (gear < Gears.length - 2 && speed > Gears[gear + 1]) gear++;
			const t = clamp((speed - Gears[gear]) / (Gears[gear + 1] - Gears[gear]), 0, 1);
			const rpm = gear === 0 ? 0.12 + 0.88 * t : 0.45 + 0.55 * t;
			out.engine = {
				frequency: 46 + rpm * 105 + gear * 6,
				gain: 0.1 + 0.08 * state.throttle + 0.04 * rpm,
				tone: 300 + rpm * 900 + state.throttle * 500,
				gear,
			};
			out.skid = clamp((state.skid - 260) / 700, 0, 1);
		}
		if (state.wanted > 0 && state.sirens.length) out.siren = clamp(1 - Math.min(...state.sirens) / SirenRange, 0, 1);
		return out;
	}

	// ---------------------------------------------------------------- Müzik (özgün)
	// Her akor bir ölçü: [bas, pad notaları...] (MIDI). Ölçü 16 adımdır.
	const Songs = {
		menu: { bpm: 80, chords: [[45, 57, 60, 64, 71], [41, 53, 57, 60, 64], [36, 55, 59, 64, 67], [43, 55, 59, 62, 64]] },
		cruise: { bpm: 96, chords: [[45, 57, 60, 64, 71], [41, 53, 57, 60, 64], [36, 55, 59, 64, 67], [43, 55, 59, 62, 64]] },
		chase: { bpm: 120, chords: [[40, 52, 55, 59, 64], [36, 52, 55, 60, 64], [38, 54, 57, 62, 66], [35, 51, 54, 59, 63]] },
	};
	// Sakin sürüş ezgisi: 8 ölçülük döngünün 5-8. ölçülerinde [adım, nota, uzunluk].
	const Motif = [
		[[0, 76, 5], [6, 74, 3], [10, 71, 5]],
		[[0, 72, 7], [8, 69, 6], [14, 72, 2]],
		[[0, 71, 5], [6, 74, 5], [12, 76, 4]],
		[[0, 74, 10], [12, 67, 4]],
	];
	const Arp = [1, 2, 3, 4, 3, 2];

	// Bir adımda çalınacak sesler: [{ kind, midi?, length (adım) , level }]
	function pattern(mode, step) {
		const song = Songs[mode];
		const s = step % 16;
		const bar = Math.floor(step / 16);
		const chord = song.chords[bar % song.chords.length];
		const out = [];
		const add = (kind, midi, length, level) => out.push({ kind, midi, length, level });
		if (mode === 'chase') {
			if (s % 4 === 0) add('kick', 0, 1, 1);
			if (s === 4 || s === 12) add('snare', 0, 1, 0.8);
			add('hat', 0, 1, s % 2 ? 0.25 : 0.45);
			add('bass', chord[0] + (s % 4 === 2 ? 12 : 0), 1, 0.75);
			if (s === 0 || s === 6) for (const midi of chord.slice(1)) add('pad', midi, 4, 0.5);
			if (s % 2 === 0) add('arp', chord[Arp[(s / 2) % Arp.length]] + 12, 1, 0.6);
			return out;
		}
		if (s === 0) for (const midi of chord.slice(1)) add('pad', midi, 16, 0.55);
		if (mode === 'menu') {
			if (s % 4 === 0) add('arp', chord[Arp[(step / 4) % Arp.length]] + 12, 3, 0.5);
			if (s === 0) add('bass', chord[0], 14, 0.35);
			return out;
		}
		if (s === 0 || s === 8 || s === 10) add('kick', 0, 1, s === 10 ? 0.55 : 0.85);
		if (s === 4 || s === 12) add('snare', 0, 1, 0.6);
		if (s % 2 === 0) add('hat', 0, 1, s % 4 === 2 ? 0.4 : 0.22);
		if (s % 2 === 0) add('bass', chord[0] + (s === 6 || s === 14 ? 12 : 0), 2, 0.55);
		if (s % 2 === 1) add('arp', chord[Arp[((step - 1) / 2) % Arp.length]] + 12, 1, 0.3);
		if (bar % 8 >= 4) for (const [at, midi, length] of Motif[bar % 4]) if (at === s) add('lead', midi, length, 0.55);
		return out;
	}

	// Aynı türden seslerin en sık tekrar aralığı (sn).
	const MinGap = { collision: 0.09, horn: 0.35, step: 0.16, pedHit: 0.12, pedScared: 1.2, wanted: 0.6 };

	class SoundEngine {
		constructor(context, settings = {}) {
			const ctx = (this.ctx = context);
			this.last = {};
			this.song = null;
			this.step = 0;
			this.next = 0;
			const gain = (value, to) => {
				const node = ctx.createGain();
				node.gain.value = value;
				if (to) node.connect(to);
				return node;
			};
			this.analyser = ctx.createAnalyser();
			this.analyser.fftSize = 2048;
			this.samples = new Float32Array(this.analyser.fftSize);
			this.analyser.connect(ctx.destination);
			const limiter = ctx.createDynamicsCompressor();
			limiter.threshold.value = -12;
			limiter.knee.value = 6;
			limiter.ratio.value = 12;
			limiter.attack.value = 0.003;
			limiter.release.value = 0.2;
			limiter.connect(this.analyser);
			this.master = gain(0.9, limiter);
			this.musicBus = gain(0, this.master);
			this.sfxBus = gain(0, this.master);
			this.musicLevel = gain(1, this.musicBus);

			// Yankı (arp ve ezgi için)
			this.echo = gain(1);
			const delay = ctx.createDelay(1);
			delay.delayTime.value = 0.47;
			const feedback = gain(0.32, delay);
			delay.connect(feedback);
			this.echo.connect(delay);
			delay.connect(this.musicLevel);

			// Gürültü kaynağı (kayma, çarpışma, davul)
			const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
			const data = noise.getChannelData(0);
			let state = 22222;
			for (let i = 0; i < data.length; i++) {
				state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
				data[i] = state / 2147483648 - 1;
			}
			this.noiseBuffer = noise;

			// Motor: iki testere dalgası ve alçak geçiren süzgeç
			this.engineGain = gain(0, this.sfxBus);
			this.engineTone = ctx.createBiquadFilter();
			this.engineTone.type = 'lowpass';
			this.engineTone.frequency.value = 500;
			this.engineTone.connect(this.engineGain);
			this.engineOscillators = [[1, 'sawtooth', 0.55], [0.5, 'square', 0.35], [2.01, 'sawtooth', 0.16]].map(([ratio, type, level]) => {
				const osc = ctx.createOscillator();
				osc.type = type;
				osc.frequency.value = 50 * ratio;
				osc.connect(gain(level, this.engineTone));
				osc.start();
				return { osc, ratio };
			});

			// Lastik kayması
			this.skidGain = gain(0, this.sfxBus);
			const skidFilter = ctx.createBiquadFilter();
			skidFilter.type = 'bandpass';
			skidFilter.frequency.value = 1500;
			skidFilter.Q.value = 5;
			skidFilter.connect(this.skidGain);
			const skid = this.noiseSource(true);
			skid.connect(skidFilter);
			skid.start();

			// Siren: perdesi yavaşça inip çıkan iki ton
			this.sirenGain = gain(0, this.sfxBus);
			const siren = ctx.createOscillator();
			siren.type = 'triangle';
			siren.frequency.value = 780;
			const wail = ctx.createOscillator();
			wail.frequency.value = 0.65;
			const depth = gain(190, siren.frequency);
			wail.connect(depth);
			siren.connect(this.sirenGain);
			siren.start();
			wail.start();

			this.setSettings(settings);
		}

		noiseSource(loop) {
			const source = this.ctx.createBufferSource();
			source.buffer = this.noiseBuffer;
			source.loop = loop;
			return source;
		}

		setSettings({ music = true, sfx = true }) {
			this.settings = { music, sfx };
			const t = this.ctx.currentTime;
			this.musicBus.gain.setValueAtTime(music ? 0.42 : 0, t);
			this.sfxBus.gain.setValueAtTime(sfx ? 1 : 0, t);
		}

		// ---- Tek seslik yapı taşları ----
		envelope(to, time, level, attack, length, release) {
			const node = this.ctx.createGain();
			node.gain.setValueAtTime(0.0001, time);
			node.gain.linearRampToValueAtTime(level, time + attack);
			node.gain.setValueAtTime(level, time + Math.max(attack, length - release));
			node.gain.exponentialRampToValueAtTime(0.0001, time + Math.max(length, attack + 0.01));
			node.connect(to);
			return node;
		}

		tone(frequency, time, length, level, { type = 'square', slide, to = this.sfxBus, attack = 0.006, release = length * 0.7, cutoff } = {}) {
			const osc = this.ctx.createOscillator();
			osc.type = type;
			osc.frequency.setValueAtTime(frequency, time);
			if (slide) osc.frequency.exponentialRampToValueAtTime(slide, time + length);
			let target = this.envelope(to, time, level, attack, length, release);
			if (cutoff) {
				const filter = this.ctx.createBiquadFilter();
				filter.type = 'lowpass';
				filter.frequency.value = cutoff;
				filter.connect(target);
				target = filter;
			}
			osc.connect(target);
			osc.start(time);
			osc.stop(time + length + 0.05);
		}

		noise(time, length, level, { type = 'lowpass', frequency = 1000, q = 0.8, to = this.sfxBus } = {}) {
			const source = this.noiseSource(false);
			const filter = this.ctx.createBiquadFilter();
			filter.type = type;
			filter.frequency.value = frequency;
			filter.Q.value = q;
			source.connect(filter);
			filter.connect(this.envelope(to, time, level, 0.002, length, length * 0.9));
			source.start(time, (time * 7.31) % 0.5);
			source.stop(time + length + 0.05);
		}

		// ---- Olay sesleri ----
		// event: session olayı ({ type, impact?, distance?, speed? }) veya { type: 'click' }
		play(event, at) {
			const t = at !== undefined ? at : this.ctx.currentTime + 0.01;
			const type = event.type;
			if (MinGap[type] && this.last[type] !== undefined && t - this.last[type] < MinGap[type]) return false;
			const near = clamp(1 - (event.distance || 0) / 6000, 0, 1);
			const tune = (notes, spacing, length, level, wave = 'square') => notes.forEach((midi, i) => this.tone(note(midi), t + i * spacing, length, level, { type: wave }));
			switch (type) {
				case 'collision': {
					const v = clamp((event.impact || 0) / 1800, 0.15, 1) * near;
					if (v < 0.03) return false;
					this.noise(t, 0.32, 0.8 * v, { frequency: 1100 });
					this.tone(95, t, 0.26, 0.8 * v, { type: 'sine', slide: 38 });
					break;
				}
				case 'horn':
					if (near < 0.05) return false;
					this.tone(392, t, 0.45, 0.12 * near, { release: 0.05 });
					this.tone(494, t, 0.45, 0.1 * near, { release: 0.05 });
					break;
				case 'pedHit':
					if (near < 0.05) return false;
					this.tone(150, t, 0.2, 0.6 * near, { type: 'sine', slide: 55 });
					this.noise(t, 0.12, 0.35 * near, { frequency: 600 });
					break;
				case 'pedScared':
					if (near < 0.2) return false;
					this.tone(560, t, 0.16, 0.06 * near, { type: 'triangle', slide: 900 });
					break;
				case 'jump':
					this.tone(250, t, 0.14, 0.14, { type: 'triangle', slide: 430 });
					break;
				case 'step':
					this.noise(t, 0.06, event.speed > 420 ? 0.2 : 0.12, { type: 'bandpass', frequency: event.speed > 420 ? 1200 : 850, q: 1.4 });
					break;
				case 'door':
					this.noise(t, 0.07, 0.35, { frequency: 1500 });
					this.noise(t + 0.13, 0.11, 0.5, { frequency: 650 });
					break;
				case 'missionStart': tune([69, 72, 76], 0.09, 0.2, 0.11); break;
				case 'objective': tune([76, 83], 0.1, 0.22, 0.13, 'triangle'); break;
				case 'missionComplete': tune([60, 64, 67, 72, 76], 0.11, 0.42, 0.13, 'triangle'); break;
				case 'missionFailed': tune([64, 60, 55], 0.18, 0.36, 0.12, 'sawtooth'); break;
				case 'wanted': tune([81, 76, 81, 76], 0.12, 0.13, 0.12, 'sawtooth'); break;
				case 'escaped': tune([67, 71, 74, 79], 0.12, 0.5, 0.12, 'triangle'); break;
				case 'arrest': this.tone(330, t, 0.9, 0.18, { type: 'sawtooth', slide: 82, cutoff: 1400 }); break;
				case 'roadblock': tune([88, 88], 0.16, 0.1, 0.1); break;
				case 'click': this.tone(720, t, 0.07, 0.09); break;
				default: return false;
			}
			this.last[type] = t;
			return true;
		}

		// ---- Müzik ----
		instrument(sound, time, step) {
			const length = sound.length * step;
			const to = this.musicLevel;
			const level = sound.level;
			switch (sound.kind) {
				case 'kick': this.tone(140, time, 0.22, 0.75 * level, { type: 'sine', slide: 42, to }); break;
				case 'snare':
					this.noise(time, 0.18, 0.3 * level, { type: 'bandpass', frequency: 1900, q: 0.7, to });
					this.tone(190, time, 0.1, 0.18 * level, { type: 'triangle', slide: 120, to });
					break;
				case 'hat': this.noise(time, 0.05, 0.16 * level, { type: 'highpass', frequency: 7000, to }); break;
				case 'bass': this.tone(note(sound.midi), time, length * 0.9, 0.3 * level, { type: 'sawtooth', cutoff: 520, to, release: length * 0.4 }); break;
				case 'pad':
					for (const detune of [0.997, 1.003]) {
						this.tone(note(sound.midi) * detune, time, length, 0.055 * level, { type: 'sawtooth', cutoff: 1500, to, attack: Math.min(0.35, length * 0.3), release: length * 0.35 });
					}
					break;
				case 'arp':
					this.tone(note(sound.midi), time, length * 0.85, 0.085 * level, { type: 'square', cutoff: 2600, to });
					this.tone(note(sound.midi), time, length * 0.85, 0.03 * level, { type: 'square', cutoff: 2000, to: this.echo });
					break;
				case 'lead':
					this.tone(note(sound.midi), time, length, 0.14 * level, { type: 'triangle', to, attack: 0.03, release: length * 0.5 });
					this.tone(note(sound.midi), time, length, 0.05 * level, { type: 'triangle', to: this.echo, attack: 0.03 });
					break;
				default:
			}
		}

		// mode: 'menu' | 'cruise' | 'chase'. until anına kadar olan adımları sıraya koyar.
		schedule(mode, until) {
			const now = this.ctx.currentTime;
			if (this.song !== mode) {
				this.step = this.song ? Math.ceil(this.step / 16) * 16 : 0;
				this.song = mode;
			}
			if (this.next < now) this.next = now + 0.05;
			const step = 60 / Songs[mode].bpm / 4;
			let guard = 0;
			while (this.next < until && guard++ < 2000) {
				if (this.settings.music) for (const sound of pattern(mode, this.step)) this.instrument(sound, this.next, step);
				this.next += step;
				this.step++;
			}
		}

		// Her karede çağrılır.
		update(direction) {
			const t = this.ctx.currentTime;
			const set = (param, value, speed = 0.06) => param.setTargetAtTime(value, t, speed);
			const engine = direction.engine;
			set(this.engineGain.gain, engine ? engine.gain : 0, 0.08);
			if (engine) {
				for (const { osc, ratio } of this.engineOscillators) set(osc.frequency, engine.frequency * ratio);
				set(this.engineTone.frequency, engine.tone);
			}
			set(this.skidGain.gain, direction.skid * 0.22, 0.05);
			set(this.sirenGain.gain, direction.siren * 0.16, 0.15);
			set(this.musicLevel.gain, direction.duck, 0.1);
			this.schedule(direction.music, t + 0.45);
		}

		// Çıkıştaki anlık ses düzeyi (RMS).
		level() {
			this.analyser.getFloatTimeDomainData(this.samples);
			let sum = 0;
			for (const v of this.samples) sum += v * v;
			return Math.sqrt(sum / this.samples.length);
		}
	}

	const ViceAudio = { direct, pattern, SoundEngine, Songs, Gears, MinGap };
	if (isNode) module.exports = ViceAudio;
	else root.ViceAudio = ViceAudio;
})(typeof self !== 'undefined' ? self : this);
