
export function spikeDownload(name, bytes) {
    const blob = new Blob([bytes], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
    return true;
}
export function spikeParam(name) {
    const v = new URLSearchParams(location.search).get(name);
    return v === null ? undefined : v;
}
export function spikeRecordFrame(mode, zoom, elements, msgs, t) {
    const w = window;
    w.__spikePerf = w.__spikePerf || { frames: [] };
    w.__spikePerf.frames.push({ mode, zoom, elements, msgs, t });
    if (w.__spikePerf.frames.length > 4096) w.__spikePerf.frames.shift();
}
