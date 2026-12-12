(async () => {
  const v = document.querySelector('#idle'), T = 12000, t0 = performance.now(), raf = [], vf = [];
  await Promise.all([
    new Promise((res) => { const f = (t) => { raf.push(t); t - t0 < T ? requestAnimationFrame(f) : res(); }; requestAnimationFrame(f); }),
    new Promise((res) => { const f = (now, m) => { vf.push(m); now - t0 < T ? v.requestVideoFrameCallback(f) : res(); }; v.requestVideoFrameCallback(f); }),
  ]);
  const d = raf.slice(1).map((t, i) => t - raf[i]), ds = [...d].sort((x, y) => x - y);
  const md = vf.slice(1).map((m, i) => m.mediaTime - vf[i].mediaTime), step = [...md].filter((x) => x > 0).sort((x, y) => x - y)[md.length >> 1];
  const gaps = {}; vf.slice(1).forEach((m, i) => { const g = Math.round(m.expectedDisplayTime - vf[i].expectedDisplayTime); gaps[g] = (gaps[g] || 0) + 1; });
  const q = v.getVideoPlaybackQuality(), big = vf.slice(1).map((m, i) => [Math.round(m.expectedDisplayTime - vf[i].expectedDisplayTime), +vf[i].mediaTime.toFixed(3), +m.mediaTime.toFixed(3)]).filter(([g]) => g > 60);
  return { show: location.pathname, seamless: v.dataset.seamless, build: BUILD, clip: v.currentSrc.split('/').pop(), size: v.videoWidth + 'x' + v.videoHeight, opacity: getComputedStyle(v).opacity,
    raf: { frames: raf.length, medianMs: +ds[ds.length >> 1].toFixed(1), over25ms: d.filter((x) => x > 25).length, over50ms: d.filter((x) => x > 50).length, worstMs: +ds[ds.length - 1].toFixed(1) },
    video: { fps: +(1 / step).toFixed(2), advanced: md.reduce((s, x) => s + (x > 0 ? Math.round(x / step) : 1), 0), presented: vf[vf.length - 1].presentedFrames - vf[0].presentedFrames,
      callbacks: vf.length, skips: md.filter((x) => x > step * 1.5).length, displayGapsMs: gaps }, big, dur: v.duration, loop: v.loop, dropped: q.droppedVideoFrames, total: q.totalVideoFrames };
})()