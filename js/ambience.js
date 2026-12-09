/**
 * The living background from the original Overwatch weather app: particles that
 * follow the current weather, and an optional ambient soundscape made with Web
 * Audio (no sound files). Motion is skipped for people who ask for reduced
 * motion, and everything pauses while the tab is hidden.
 */

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Ambience {
  constructor(canvas, button) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.button = button;
    this.condition = 'Clear';
    this.isDay = true;
    this.particles = [];
    this.flash = 0;
    this.frame = null;
    this.audio = null;
    this.soundOn = false;
    this.soundGen = 0;
    this.nodes = [];

    window.addEventListener('resize', () => this.reset());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.stop();
      else this.start();
      if (this.audio) document.hidden ? this.audio.suspend() : this.soundOn && this.audio.resume();
    });
    button.addEventListener('click', () => this.toggleSound());
    this.renderButton();
  }

  set(condition, isDay) {
    const changed = condition !== this.condition || isDay !== this.isDay;
    this.condition = condition;
    this.isDay = isDay;
    if (changed || !this.frame) this.reset();
    if (changed && this.soundOn) this.playSound();
  }

  // ── Particles ─────────────────────────────────────────────────────────────

  reset() {
    this.stop();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(window.innerWidth * dpr);
    this.canvas.height = Math.round(window.innerHeight * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.ctx.clearRect(0, 0, this.w, this.h);
    if (reducedMotion()) return;
    this.particles = this.makeParticles();
    this.flash = this.condition === 'Thunderstorm' ? 0.5 : 0;
    this.start();
  }

  makeParticles() {
    const { w, h } = this;
    const rnd = (a, b) => a + Math.random() * (b - a);
    const n = (base) => Math.round(base * Math.min(1, (w * h) / (1280 * 800)));
    const make = (count, f) => Array.from({ length: n(count) }, f);
    switch (this.condition) {
      case 'Rain':
      case 'Drizzle':
      case 'Thunderstorm':
        return make(this.condition === 'Drizzle' ? 90 : 160, () => ({
          x: rnd(0, w), y: rnd(-30, h), len: rnd(8, 16), vy: rnd(5, 11), vx: rnd(-0.6, 0.2), a: rnd(0.25, 0.55),
        }));
      case 'Snow':
        return make(100, () => ({ x: rnd(0, w), y: rnd(0, h), r: rnd(1, 3.5), vy: rnd(0.4, 1.4), vx: rnd(-0.3, 0.3), a: rnd(0.4, 0.9) }));
      case 'Clouds':
      case 'Fog':
        return make(this.condition === 'Fog' ? 50 : 36, () => ({ x: rnd(0, w), y: rnd(0, h * 0.7), r: rnd(30, 70), vy: 0, vx: rnd(0.05, 0.25), a: rnd(0.05, 0.14) }));
      default:
        return make(60, () => ({ x: rnd(0, w), y: rnd(0, h), r: rnd(0.8, 2.6), vy: rnd(-0.15, 0.15), vx: rnd(-0.15, 0.15), a: rnd(0.2, 0.5) }));
    }
  }

  start() {
    if (this.frame || reducedMotion() || document.hidden) return;
    const tick = () => {
      this.draw();
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  stop() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  draw() {
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);
    const night = !this.isDay;
    if (this.condition === 'Thunderstorm') {
      if (Math.random() < 0.002) this.flash = 0.45;
      if (this.flash > 0) {
        ctx.fillStyle = `rgba(230, 232, 200, ${this.flash * 0.3})`;
        ctx.fillRect(0, 0, w, h);
        this.flash -= 0.02;
      }
    }
    const rain = night ? '170, 200, 160' : '70, 110, 80';
    const dust = night ? '230, 220, 160' : '190, 160, 70';
    const mist = night ? '170, 190, 160' : '140, 165, 130';

    for (const p of this.particles) {
      if (p.len) {
        ctx.strokeStyle = `rgba(${rain}, ${p.a})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x + p.vx * 1.5, p.y + p.len);
        ctx.stroke();
      } else {
        ctx.fillStyle = this.condition === 'Snow' ? `rgba(250, 255, 248, ${p.a})`
          : this.condition === 'Clouds' || this.condition === 'Fog' ? `rgba(${mist}, ${p.a})`
            : `rgba(${dust}, ${p.a})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      p.x += p.vx;
      p.y += p.vy;
      if (p.y > h + 40) { p.y = -20; p.x = Math.random() * w; }
      if (p.y < -80) p.y = h + 40;
      if (p.x > w + 80) p.x = -60;
      if (p.x < -80) p.x = w + 60;
    }
  }

  // ── Sound ─────────────────────────────────────────────────────────────────

  toggleSound() {
    this.soundOn = !this.soundOn;
    if (this.soundOn) {
      if (!this.audio) {
        this.audio = new (window.AudioContext || window.webkitAudioContext)();
        this.master = this.audio.createGain();
        this.master.gain.value = 0.4;
        this.master.connect(this.audio.destination);
      }
      this.audio.resume();
      this.playSound();
    } else {
      this.stopSound();
    }
    this.renderButton();
  }

  renderButton() {
    this.button.setAttribute('aria-pressed', String(this.soundOn));
    this.button.querySelector('use')?.setAttribute('href', this.soundOn ? '#i-sound-on' : '#i-sound-off');
    this.button.querySelector('span').textContent = this.soundOn ? 'Sound on' : 'Sound off';
  }

  stopSound() {
    this.soundGen++;
    for (const n of this.nodes) {
      try { n.stop?.(); } catch { /* already stopped */ }
      n.disconnect();
    }
    this.nodes = [];
  }

  noise(seconds) {
    const ac = this.audio;
    const buf = ac.createBuffer(1, Math.round(seconds * ac.sampleRate), ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 0.6;
    return buf;
  }

  loopNoise(type, freq, gain, q = 1) {
    const ac = this.audio;
    const src = ac.createBufferSource();
    src.buffer = this.noise(8);
    src.loop = true;
    const filter = ac.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const g = ac.createGain();
    g.gain.value = gain;
    src.connect(filter).connect(g).connect(this.master);
    src.start();
    this.nodes.push(src, filter, g);
  }

  blip(freq, gain, dur) {
    const ac = this.audio;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(gain, ac.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
    o.connect(g).connect(this.master);
    o.start();
    o.stop(ac.currentTime + dur);
  }

  /** Re-run `fn` every `min`..`max` ms until the sound changes. */
  every(min, max, fn) {
    const gen = this.soundGen;
    const loop = () => {
      if (gen !== this.soundGen || !this.soundOn) return;
      fn();
      setTimeout(loop, min + Math.random() * (max - min));
    };
    loop();
  }

  playSound() {
    if (!this.audio) return;
    this.stopSound();
    switch (this.condition) {
      case 'Clear':
        this.loopNoise('lowpass', 300, 0.06);
        if (this.isDay) this.every(2500, 5000, () => this.blip(1400 + Math.random() * 500, 0.08, 0.3));
        else this.every(700, 1400, () => this.blip(4200 + Math.random() * 300, 0.025, 0.08)); // crickets
        break;
      case 'Clouds':
      case 'Fog':
        this.loopNoise('lowpass', 480, 0.18, 4);
        break;
      case 'Rain':
      case 'Drizzle':
        this.loopNoise('highpass', 800, this.condition === 'Rain' ? 0.26 : 0.16, 2);
        this.every(300, 1000, () => this.blip(1800, 0.06, 0.18));
        break;
      case 'Thunderstorm':
        this.loopNoise('highpass', 700, 0.3);
        this.every(6000, 11000, () => {
          const ac = this.audio;
          const src = ac.createBufferSource();
          src.buffer = this.noise(1.8);
          const f = ac.createBiquadFilter();
          f.type = 'lowpass';
          f.frequency.value = 170;
          const g = ac.createGain();
          g.gain.setValueAtTime(0.55, ac.currentTime);
          g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 1.6);
          src.connect(f).connect(g).connect(this.master);
          src.start();
        });
        break;
      case 'Snow':
        this.loopNoise('bandpass', 2400, 0.1, 2);
        break;
      default:
        this.loopNoise('lowpass', 300, 0.06);
    }
  }
}
