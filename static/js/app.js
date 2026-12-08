/**
 * Wi-Fi Share - Main JavaScript Application
 */

// ========== GLOBAL STATE ==========
let selectedFiles = [];
let currentFilter = 'all';

// ========== TOAST NOTIFICATIONS ==========
function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    
    const icons = { success: '✅', error: '❌', info: 'ℹ️', warning: '⚠️' };
    toast.innerHTML = `<span>${icons[type]}</span><span>${message}</span>`;
    
    container.appendChild(toast);
    
    setTimeout(() => toast.remove(), 3000);
}

// ========== DRAG & DROP ==========
const dropZone = document.getElementById('dropZone');
const fileInput = document.getElementById('fileInput');

['dragenter', 'dragover', 'dragleave', 'drop'].forEach(event => {
    dropZone.addEventListener(event, e => {
        e.preventDefault();
        e.stopPropagation();
    });
});

['dragenter', 'dragover'].forEach(event => {
    dropZone.addEventListener(event, () => dropZone.classList.add('drag-over'));
});

['dragleave', 'drop'].forEach(event => {
    dropZone.addEventListener(event, () => dropZone.classList.remove('drag-over'));
});

dropZone.addEventListener('drop', e => {
    const files = e.dataTransfer.files;
    handleFiles(files);
});

fileInput.addEventListener('change', e => {
    handleFiles(e.target.files);
});

function handleFiles(files) {
    for (let file of files) {
        if (!selectedFiles.find(f => f.name === file.name)) {
            selectedFiles.push(file);
        }
    }
    renderSelectedFiles();
}

function renderSelectedFiles() {
    const container = document.getElementById('selectedFiles');
    if (selectedFiles.length === 0) {
        container.innerHTML = '';
        return;
    }
    
    container.innerHTML = selectedFiles.map((file, i) => `
        <div class="selected-file">
            <span class="name">${file.name}</span>
            <span class="size">${formatSize(file.size)}</span>
            <span class="remove" onclick="removeFile(${i})">&times;</span>
        </div>
    `).join('');
}

function removeFile(index) {
    selectedFiles.splice(index, 1);
    renderSelectedFiles();
}

function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

// ========== UPLOAD ==========
function uploadFiles() {
    if (selectedFiles.length === 0) {
        showToast('Please select files to upload', 'warning');
        return;
    }
    
    const formData = new FormData();
    for (let file of selectedFiles) {
        formData.append('files', file);
    }
    
    const xhr = new XMLHttpRequest();
    const progressContainer = document.getElementById('progressContainer');
    const progressFill = document.getElementById('progressFill');
    const progressPercent = document.getElementById('progressPercent');
    const progressSpeed = document.getElementById('progressSpeed');
    const progressEta = document.getElementById('progressEta');
    const uploadBtn = document.getElementById('uploadBtn');
    
    const startTime = Date.now();
    
    progressContainer.classList.add('active');
    uploadBtn.disabled = true;
    
    xhr.upload.onprogress = e => {
        if (e.lengthComputable) {
            const percent = (e.loaded / e.total) * 100;
            progressFill.style.width = percent + '%';
            progressPercent.textContent = percent.toFixed(1) + '%';
            
            const elapsed = (Date.now() - startTime) / 1000;
            const speed = e.loaded / elapsed;
            const remaining = (e.total - e.loaded) / speed;
            
            progressSpeed.textContent = formatSize(speed) + '/s';
            progressEta.textContent = remaining.toFixed(0) + 's left';
        }
    };
    
    xhr.onload = () => {
        uploadBtn.disabled = false;
        if (xhr.status === 200) {
            showToast(`Successfully uploaded ${selectedFiles.length} file(s)`, 'success');
            selectedFiles = [];
            renderSelectedFiles();
            setTimeout(() => location.reload(), 1000);
        } else {
            showToast('Upload failed. Please try again.', 'error');
            progressContainer.classList.remove('active');
        }
    };
    
    xhr.onerror = () => {
        uploadBtn.disabled = false;
        showToast('Network error. Please check your connection.', 'error');
        progressContainer.classList.remove('active');
    };
    
    xhr.open('POST', '/upload');
    xhr.send(formData);
}

// ========== SEARCH & FILTER ==========
function filterFiles() {
    const query = document.getElementById('searchInput').value.toLowerCase();
    const items = document.querySelectorAll('.file-item');
    
    items.forEach(item => {
        const name = item.dataset.name.toLowerCase();
        const category = item.dataset.category;
        const matchesSearch = name.includes(query);
        const matchesFilter = currentFilter === 'all' || category === currentFilter;
        
        item.style.display = (matchesSearch && matchesFilter) ? 'flex' : 'none';
    });
}

function setFilter(filter, btn) {
    currentFilter = filter;
    document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    filterFiles();
}

function sortFiles() {
    const sortValue = document.getElementById('sortSelect').value;
    const fileList = document.getElementById('fileList');
    const items = Array.from(fileList.querySelectorAll('.file-item'));
    
    items.sort((a, b) => {
        switch(sortValue) {
            case 'name-asc': return a.dataset.name.localeCompare(b.dataset.name);
            case 'name-desc': return b.dataset.name.localeCompare(a.dataset.name);
            case 'size-asc': return parseInt(a.dataset.size) - parseInt(b.dataset.size);
            case 'size-desc': return parseInt(b.dataset.size) - parseInt(a.dataset.size);
            case 'date-asc': return parseFloat(a.dataset.mtime) - parseFloat(b.dataset.mtime);
            case 'date-desc': return parseFloat(b.dataset.mtime) - parseFloat(a.dataset.mtime);
            default: return 0;
        }
    });
    
    items.forEach(item => fileList.appendChild(item));
}

function getSelectedFiles() {
    return Array.from(document.querySelectorAll('.file-checkbox:checked'))
        .map(checkbox => checkbox.value);
}

function updateSelectedCount() {
    const count = getSelectedFiles().length;
    document.getElementById('selectedCount').textContent = count;
}

function toggleAllFiles() {
    const checkboxes = Array.from(document.querySelectorAll('.file-checkbox'));
    const shouldSelect = checkboxes.some(checkbox => !checkbox.checked);
    checkboxes.forEach(checkbox => { checkbox.checked = shouldSelect; });
    updateSelectedCount();
}

function downloadSelected() {
    const files = getSelectedFiles();
    if (files.length === 0) {
        showToast('Select at least one file to download', 'warning');
        return;
    }

    const button = document.querySelector('.download-all');
    button.disabled = true;

    // Browsers download one file per request. Trigger them one at a time so
    // the same file is not skipped and the browser can ask for permission.
    files.forEach((filename, index) => {
        setTimeout(() => {
            const link = document.createElement('a');
            link.href = '/download/' + encodeURIComponent(filename);
            link.download = filename;
            link.rel = 'noopener';
            document.body.appendChild(link);
            link.click();
            link.remove();
        }, index * 450);
    });

    if (files.length === 1) {
        showToast('Downloading 1 file', 'success');
    } else {
        showToast(
            `Starting ${files.length} separate downloads. Allow multiple downloads if asked.`,
            'info'
        );
    }

    setTimeout(() => {
        button.disabled = false;
        button.innerHTML = `⬇️ Download selected (<span id="selectedCount">${getSelectedFiles().length}</span>)`;
    }, files.length * 450 + 1200);
}

// ========== FILE ACTIONS ==========
function copyLink(filename) {
    const url = window.location.origin + '/download/' + encodeURIComponent(filename);
    
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(() => {
            showToast('Link copied to clipboard!', 'success');
        }).catch(() => fallbackCopy(url));
    } else {
        fallbackCopy(url);
    }
}

function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
        document.execCommand('copy');
        showToast('Link copied to clipboard!', 'success');
    } catch (e) {
        showToast('Failed to copy link', 'error');
    }
    document.body.removeChild(ta);
}

function deleteFile(filename) {
    if (!confirm(`Are you sure you want to delete "${filename}"?`)) return;
    
    fetch('/delete/' + encodeURIComponent(filename), { method: 'DELETE' })
        .then(res => res.json())
        .then(data => {
            if (data.success) {
                showToast('File deleted successfully', 'success');
                setTimeout(() => location.reload(), 500);
            } else {
                showToast(data.error || 'Failed to delete file', 'error');
            }
        })
        .catch(() => showToast('Network error', 'error'));
}

// ========== PREVIEW ==========
function previewFile(filename, category) {
    const modal = document.getElementById('previewModal');
    const title = document.getElementById('previewTitle');
    const body = document.getElementById('previewBody');
    
    title.textContent = filename;
    const url = '/stream/' + encodeURIComponent(filename);
    
    let content = '';
    switch(category) {
        case 'image':
            content = `<img src="${url}" alt="${filename}">`;
            break;
        case 'video':
            content = `<video src="${url}" controls autoplay></video>`;
            break;
        case 'audio':
            content = `<audio src="${url}" controls autoplay style="width: 400px;"></audio>`;
            break;
        case 'document':
            if (filename.toLowerCase().endsWith('.pdf')) {
                content = `<iframe src="${url}"></iframe>`;
            }
            break;
        default:
            content = '<p>Preview not available</p>';
    }
    
    body.innerHTML = content;
    modal.classList.add('active');
}

function closeModal() {
    const modal = document.getElementById('previewModal');
    modal.classList.remove('active');
    document.getElementById('previewBody').innerHTML = '';
}

// Close modal on escape key
document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeModal();
});

// Close modal on outside click
document.getElementById('previewModal').addEventListener('click', e => {
    if (e.target.id === 'previewModal') closeModal();
});

// ========== PHONE -> PC VIDEO STREAMING ==========
const CAST_CHUNK_SIZE = 4 * 1024 * 1024;
const BROWSER_VIDEO_EXTENSIONS = ['.mp4', '.webm', '.m4v', '.ogv', '.3gp'];

let pendingStreamFile = null;
let streamUploading = false;
let renderedCastId = null;
let renderedCastStatus = null;
let lastPlayedCastId = null;

const streamInput = document.getElementById('streamInput');
const streamSendBtn = document.getElementById('streamSendBtn');

function getDeviceId() {
    try {
        let id = localStorage.getItem('wifiShareDeviceId');
        if (!id) {
            id = (window.crypto && window.crypto.randomUUID)
                ? window.crypto.randomUUID()
                : `dev-${Date.now()}-${Math.random().toString(16).slice(2)}`;
            localStorage.setItem('wifiShareDeviceId', id);
        }
        return id;
    } catch (error) {
        return 'unknown-device';
    }
}

function isKnownVideoFile(filename) {
    const dot = filename.lastIndexOf('.');
    if (dot === -1) return false;
    return [
        '.mp4', '.webm', '.mkv', '.avi', '.mov', '.flv', '.wmv', '.m4v',
        '.3gp', '.ogv', '.ts', '.mts', '.m2ts'
    ].includes(filename.slice(dot).toLowerCase());
}

function isBrowserPlayableVideo(filename) {
    const dot = filename.lastIndexOf('.');
    if (dot === -1) return false;
    return BROWSER_VIDEO_EXTENSIONS.includes(filename.slice(dot).toLowerCase());
}

if (streamInput) {
    streamInput.addEventListener('change', event => {
        const file = event.target.files && event.target.files[0];
        if (!file) return;
        selectStreamVideo(file);
    });
}

function selectStreamVideo(file) {
    if (!file.type.startsWith('video/') && !isKnownVideoFile(file.name)) {
        showToast('Please choose a video file', 'warning');
        return;
    }

    pendingStreamFile = file;
    const playable = isBrowserPlayableVideo(file.name);
    const pick = document.getElementById('streamPick');
    pick.innerHTML = `
        <div class="stream-picked">
            <span class="stream-picked-icon">🎬</span>
            <div class="stream-picked-info">
                <div class="stream-picked-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</div>
                <div class="stream-picked-meta">${formatSize(file.size)}${playable ? '' : ' · format may not play in a browser'}</div>
            </div>
            <button class="stream-clear" type="button" title="Remove" onclick="clearStreamSelection()">&times;</button>
        </div>
    `;
    streamSendBtn.disabled = false;
    streamSendBtn.innerHTML = '<span>📡</span> <span id="streamSendLabel">Stream to PC</span>';

    if (!playable) {
        showToast('This format may not play in the PC browser. MP4/WebM is recommended.', 'warning');
    }
}

function clearStreamSelection() {
    pendingStreamFile = null;
    if (streamInput) streamInput.value = '';
    document.getElementById('streamPick').innerHTML =
        '<span class="stream-empty">No video selected yet</span>';
    streamSendBtn.disabled = true;
}

function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function setStreamProgress(loaded, total, startedAt) {
    const fill = document.getElementById('streamProgressFill');
    const percentLabel = document.getElementById('streamPercent');
    const speedLabel = document.getElementById('streamSpeed');
    const etaLabel = document.getElementById('streamEta');
    if (!fill) return;

    const percent = total > 0 ? (loaded / total) * 100 : 0;
    fill.style.width = Math.min(percent, 100) + '%';
    percentLabel.textContent = percent.toFixed(1) + '%';

    const elapsed = Math.max((Date.now() - startedAt) / 1000, 0.1);
    const speed = loaded / elapsed;
    speedLabel.textContent = formatSize(speed) + '/s';
    etaLabel.textContent = speed > 0 ? `${Math.max(total - loaded, 0) / speed | 0}s left` : '-';
}

async function findMp4MoovRange(file) {
    // Read only the MP4 box headers and locate the "moov" atom. Camera
    // recordings often keep it at the end, and the browser needs it before
    // playback can start.
    if (!/\.(mp4|m4v|mov|3gp)$/i.test(file.name)) return null;
    try {
        let position = 0;
        for (let index = 0; index < 64 && position + 8 <= file.size; index += 1) {
            const buffer = await file
                .slice(position, Math.min(position + 16, file.size))
                .arrayBuffer();
            if (buffer.byteLength < 8) return null;

            const view = new DataView(buffer);
            let boxSize = view.getUint32(0);
            const boxType = String.fromCharCode(
                view.getUint8(4), view.getUint8(5), view.getUint8(6), view.getUint8(7)
            );
            let headerSize = 8;

            if (boxSize === 1) {
                if (buffer.byteLength < 16) return null;
                boxSize = view.getUint32(8) * 4294967296 + view.getUint32(12);
                headerSize = 16;
            } else if (boxSize === 0) {
                boxSize = file.size - position;
            }

            if (boxSize < headerSize || position + boxSize > file.size) return null;
            if (boxType === 'moov') {
                return { start: position, end: position + boxSize };
            }
            position += boxSize;
        }
    } catch (error) {
        // Fall back to sending the tail of the file first.
    }
    return null;
}

async function uploadCastRange(castId, file, start, stop, sentBytes, startedAt) {
    let offset = start;
    while (offset < stop) {
        const end = Math.min(offset + CAST_CHUNK_SIZE, stop);
        const chunk = file.slice(offset, end);
        const response = await fetch('/cast/chunk/' + castId, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/octet-stream',
                'X-Cast-Offset': String(offset)
            },
            body: chunk
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            throw new Error(result.error || 'Upload failed');
        }
        offset = end;
        sentBytes += chunk.size;
        setStreamProgress(sentBytes, file.size, startedAt);
    }
    return sentBytes;
}

async function startStreamUpload() {
    if (!pendingStreamFile) {
        showToast('Choose a video first', 'warning');
        return;
    }
    if (streamUploading) return;

    const file = pendingStreamFile;
    const deviceId = getDeviceId();
    const progressContainer = document.getElementById('streamProgressContainer');
    const startedAt = Date.now();
    let castId = null;

    streamUploading = true;
    streamSendBtn.disabled = true;
    streamSendBtn.innerHTML = '<span>⏳</span> <span id="streamSendLabel">Preparing…</span>';
    progressContainer.classList.add('active');
    setStreamProgress(0, file.size, startedAt);

    try {
        const beginResponse = await fetch('/cast/begin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                filename: file.name,
                size: file.size,
                type: file.type,
                device_id: deviceId
            })
        });
        const begin = await beginResponse.json().catch(() => ({}));
        if (!beginResponse.ok || !begin.success) {
            throw new Error(begin.error || 'Could not start streaming');
        }

        castId = begin.cast_id;

        // Send the metadata (moov atom) first so the PC can start playing
        // before the rest of the file has arrived. If the format is not MP4,
        // send the tail first because WebM keeps its cues there.
        const moov = await findMp4MoovRange(file);
        let segments;
        if (moov) {
            segments = [[moov.start, moov.end]];
            if (moov.start > 0) segments.push([0, moov.start]);
            if (moov.end < file.size) segments.push([moov.end, file.size]);
        } else {
            const tailSize = Math.min(file.size, 16 * 1024 * 1024);
            const tailStart = file.size - tailSize;
            segments = [[tailStart, file.size]];
            if (tailStart > 0) segments.push([0, tailStart]);
        }

        let sent = 0;
        for (const [start, stop] of segments) {
            if (stop > start) {
                sent = await uploadCastRange(
                    castId, file, start, stop, sent, startedAt
                );
            }
        }

        // Show the player immediately so the other device can start.
        pollCast(true);

        const finishResponse = await fetch('/cast/finish/' + castId, { method: 'POST' });
        const finish = await finishResponse.json().catch(() => ({}));
        if (!finishResponse.ok || !finish.success) {
            throw new Error(finish.error || 'Could not finish streaming');
        }

        showToast(`Streaming "${file.name}" to your PC`, 'success');
        pendingStreamFile = null;
        if (streamInput) streamInput.value = '';
        document.getElementById('streamPick').innerHTML =
            '<span class="stream-empty">Video sent. Pick another one anytime.</span>';
        streamSendBtn.innerHTML = '<span>✅</span> <span id="streamSendLabel">Sent</span>';

        pollCast(true);
    } catch (error) {
        showToast(error.message || 'Streaming failed', 'error');
        if (castId) {
            fetch('/cast/cancel/' + castId, { method: 'POST' }).catch(() => {});
        }
    } finally {
        streamUploading = false;
        setTimeout(() => {
            streamSendBtn.disabled = !pendingStreamFile;
            if (pendingStreamFile) {
                streamSendBtn.innerHTML = '<span>📡</span> <span id="streamSendLabel">Stream to PC</span>';
            }
        }, 1500);
    }
}

function castProgressMarkup() {
    return `
        <div class="cast-upload-progress" id="castUploadProgress">
            <div class="progress-bar"><div class="progress-fill" id="castIncomingFill"></div></div>
            <div class="progress-text">
                <span id="castIncomingPercent">0%</span>
                <span id="castIncomingSize">-</span>
            </div>
        </div>
    `;
}

function castSendingMarkup(cast) {
    return `
        <div class="cast-uploading" id="castSenderView">
            <div class="cast-badge">
                <span class="cast-live-dot"></span>
                <span id="castBadgeText">Sending to PC</span>
            </div>
            <div class="cast-file" title="${escapeHtml(cast.filename)}">${escapeHtml(cast.filename)}</div>
            ${castProgressMarkup()}
            <p class="stream-hint">
                Your PC can start playing while the video is still sending.
            </p>
        </div>
    `;
}

function castSentMarkup(cast) {
    const watchUrl = '/watch/' + encodeURIComponent(cast.filename);
    const downloadUrl = '/download/' + encodeURIComponent(cast.filename);
    return `
        <div class="cast-ready">
            <div class="cast-badge">
                <span class="cast-live-dot"></span>
                <span id="castBadgeText">Sent to PC</span>
            </div>
            <div class="cast-file" title="${escapeHtml(cast.filename)}">${escapeHtml(cast.filename)}</div>
            <p class="stream-hint">The video is playing on your PC. You can open it here too.</p>
            <div class="cast-actions">
                <a class="action-btn stream" href="${watchUrl}" target="_blank" rel="noopener">▶️ Play here</a>
                <a class="action-btn download" href="${downloadUrl}">⬇️ Download</a>
                <span class="stream-hint">${escapeHtml(cast.size_formatted)}</span>
            </div>
        </div>
    `;
}

function castPlayerMarkup(cast, uploading, autoplay) {
    const watchUrl = '/watch/' + encodeURIComponent(cast.filename);
    const downloadUrl = '/download/' + encodeURIComponent(cast.filename);
    const streamUrl = cast.url || '/stream/' + encodeURIComponent(cast.filename);
    const badgeText = uploading ? 'Incoming video' : 'Now streaming';
    const note = uploading
        ? `<p class="stream-hint" id="castSendingNote">Playing while the phone is still sending…</p>`
        : '';
    const actions = `
        <div class="cast-actions" id="castActions">
            <a class="action-btn stream" href="${watchUrl}" target="_blank" rel="noopener">▶️ Full player</a>
            ${uploading ? '' : `<a class="action-btn download" href="${downloadUrl}">⬇️ Download</a>`}
            <span class="stream-hint">${escapeHtml(cast.size_formatted)}</span>
        </div>
    `;

    if (!cast.playable) {
        return `
            <div class="cast-ready">
                <div class="cast-badge">
                    <span class="cast-live-dot"></span>
                    <span id="castBadgeText">${uploading ? 'Receiving' : 'Received'}</span>
                </div>
                <div class="cast-file" title="${escapeHtml(cast.filename)}">${escapeHtml(cast.filename)}</div>
                <p class="stream-hint">
                    ${uploading
                        ? 'Receiving the video. It will be ready to download when the transfer finishes.'
                        : 'This format may not play in the browser. Download it and open it in VLC.'}
                </p>
                ${castProgressMarkup()}
                ${actions}
            </div>
        `;
    }

    return `
        <div class="cast-ready">
            <div class="cast-badge">
                <span class="cast-live-dot"></span>
                <span id="castBadgeText">${badgeText}</span>
            </div>
            <div class="cast-file" title="${escapeHtml(cast.filename)}">${escapeHtml(cast.filename)}</div>
            <video id="castVideo" class="cast-video" src="${streamUrl}" controls playsinline
                preload="auto" ${autoplay ? 'autoplay' : ''}></video>
            ${castProgressMarkup()}
            ${note}
            ${actions}
        </div>
    `;
}

function updateCastProgress(cast) {
    const wrap = document.getElementById('castUploadProgress');
    const fill = document.getElementById('castIncomingFill');
    const percent = document.getElementById('castIncomingPercent');
    const size = document.getElementById('castIncomingSize');

    if (wrap) wrap.style.display = cast.status === 'uploading' ? '' : 'none';
    if (fill) fill.style.width = Math.min(cast.percent, 100) + '%';
    if (percent) percent.textContent = cast.percent.toFixed(1) + '%';
    if (size) size.textContent = `${cast.received_formatted} / ${cast.size_formatted}`;
}

function startCastPlayback(shouldAutoplay) {
    const video = document.getElementById('castVideo');
    if (!video) return;
    video.addEventListener('error', () => {
        showToast('The browser could not play this video. Try MP4/WebM.', 'error');
    });
    if (shouldAutoplay) {
        const playPromise = video.play();
        if (playPromise && playPromise.catch) {
            playPromise.catch(() => {});
        }
    }
}

function renderCast(cast) {
    const area = document.getElementById('castArea');
    if (!area) return;

    if (!cast) {
        if (renderedCastId !== null) {
            renderedCastId = null;
            renderedCastStatus = null;
            area.innerHTML = `
                <div class="cast-empty">
                    <span class="cast-empty-icon">📡</span>
                    <p>Waiting for a video from your phone…</p>
                    <p class="stream-hint">Pick a video on your phone and it will appear here automatically.</p>
                </div>
            `;
        }
        return;
    }

    const sameCast = renderedCastId === cast.id;
    const statusChanged = renderedCastStatus !== cast.status;
    const isSender = cast.sender_id === getDeviceId();
    // Only autoplay a fresh cast. Reopening the page should not blast an old
    // video that was sent hours ago.
    const isFresh = (Date.now() / 1000) - cast.created < 300;
    const shouldAutoplay = !isSender && isFresh && cast.id !== lastPlayedCastId;

    if (cast.status === 'uploading') {
        if (isSender) {
            if (!sameCast || !document.getElementById('castSenderView')) {
                renderedCastId = cast.id;
                renderedCastStatus = cast.status;
                area.innerHTML = castSendingMarkup(cast);
            }
            updateCastProgress(cast);
            return;
        }

        // Another device is sending. Start the player right away and let the
        // server feed it bytes as the phone uploads them.
        if (!sameCast || !document.getElementById('castVideo')) {
            renderedCastId = cast.id;
            renderedCastStatus = cast.status;
            lastPlayedCastId = cast.id;
            area.innerHTML = castPlayerMarkup(cast, true, shouldAutoplay);
            startCastPlayback(shouldAutoplay);
            if (cast.playable) {
                showToast(
                    `Receiving "${cast.filename}" from the phone. Playing while it sends…`,
                    'info'
                );
            }
        }
        updateCastProgress(cast);
        return;
    }

    if (cast.status === 'ready') {
        // The viewer already has the video element from the sending phase.
        // Keep it playing instead of rebuilding and restarting it.
        if (sameCast && statusChanged && document.getElementById('castVideo')) {
            renderedCastStatus = cast.status;
            const badge = document.getElementById('castBadgeText');
            if (badge) badge.textContent = 'Now streaming';
            const note = document.getElementById('castSendingNote');
            if (note) note.remove();
            const actions = document.getElementById('castActions');
            if (actions && !actions.querySelector('.action-btn.download')) {
                const link = document.createElement('a');
                link.className = 'action-btn download';
                link.href = '/download/' + encodeURIComponent(cast.filename);
                link.textContent = '⬇️ Download';
                actions.insertBefore(link, actions.lastElementChild);
            }
            updateCastProgress(cast);
            return;
        }

        if (sameCast && !statusChanged) return;

        renderedCastId = cast.id;
        renderedCastStatus = cast.status;

        if (isSender) {
            area.innerHTML = castSentMarkup(cast);
            return;
        }

        lastPlayedCastId = cast.id;
        area.innerHTML = castPlayerMarkup(cast, false, shouldAutoplay);
        updateCastProgress(cast);
        startCastPlayback(shouldAutoplay);

        if (shouldAutoplay) {
            showToast(`Now streaming from your phone: ${cast.filename}`, 'success');
        }
    }
}

async function pollCast(force = false) {
    if (!force && document.hidden) return;
    try {
        const response = await fetch('/cast/current', { cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json();
        renderCast(data.cast);
    } catch (error) {
        // Server may be restarting; try again on the next tick.
    }
}

if (streamInput) {
    pollCast(true);
    setInterval(() => pollCast(false), 2500);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) pollCast(true);
    });
}

// ========== CLIPBOARD PASTE ==========
document.addEventListener('paste', async e => {
    const items = e.clipboardData?.items;
    if (!items) return;
    
    for (let item of items) {
        if (item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) {
                const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
                const newFile = new File([file], `clipboard-${timestamp}.png`, { type: file.type });
                handleFiles([newFile]);
                showToast('Image pasted from clipboard!', 'info');
            }
        }
    }
});
