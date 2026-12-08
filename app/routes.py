# Flask routes for the Wi-Fi File Share application
import os
import mimetypes
import threading
import time
import uuid
from urllib.parse import quote

from flask import (
    Blueprint, request, render_template, send_from_directory, abort, jsonify,
    Response
)

from app.config import (
    SHARED_FOLDER, PORT, MAX_CONTENT_LENGTH, CAST_FOLDER,
    VIDEO_EXTENSIONS, BROWSER_VIDEO_EXTENSIONS
)
from app.utils import (
    get_local_ip, generate_qr_code, list_shared_files,
    get_storage_stats, sanitize_filename, format_size
)

# Make sure common video types are served with a useful MIME type
for _ext, _mime in {
    ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm",
    ".mkv": "video/x-matroska", ".mov": "video/quicktime",
    ".avi": "video/x-msvideo", ".3gp": "video/3gpp", ".ogv": "video/ogg",
}.items():
    mimetypes.add_type(_mime, _ext)

# Create blueprint
main = Blueprint('main', __name__)

# ========== PHONE -> PC VIDEO STREAMING ==========
# A "cast" is started by a phone, uploaded in chunks and then played on any
# other device through the normal /stream endpoint.
CAST_LOCK = threading.Lock()
CAST_SESSIONS = {}
CAST_CURRENT_ID = None
CAST_MAX_AGE = 60 * 60
CAST_MAX_SESSIONS = 20


def _safe_shared_path(filename):
    """Resolve a path inside the shared folder, or return None."""
    shared_root = os.path.realpath(SHARED_FOLDER)
    try:
        full_path = os.path.realpath(os.path.join(SHARED_FOLDER, filename))
        if os.path.commonpath([shared_root, full_path]) != shared_root:
            return None
    except ValueError:
        return None
    return full_path


def _unique_shared_name(filename):
    """Return a non-conflicting file name inside the shared folder."""
    filename = sanitize_filename(os.path.basename(filename))
    stem, extension = os.path.splitext(filename)
    candidate = filename
    index = 2
    while os.path.exists(os.path.join(SHARED_FOLDER, candidate)):
        candidate = f"{stem} ({index}){extension}"
        index += 1
    return candidate


def _remove_upload(session):
    """Delete an unfinished cast file, ignoring errors."""
    if session.get("status") == "ready":
        return
    session["status"] = "canceled"
    path = session.get("path") or session.get("part_path")
    if not path:
        return
    try:
        if os.path.exists(path):
            os.remove(path)
    except OSError:
        pass


def _drop_session(session):
    """Forget a session, deleting the file only if it never finished."""
    if session["status"] != "ready":
        _remove_upload(session)
    CAST_SESSIONS.pop(session["id"], None)


def _cleanup_casts():
    """Drop old cast sessions and unfinished upload files."""
    global CAST_CURRENT_ID
    now = time.time()
    with CAST_LOCK:
        for cast_id, session in list(CAST_SESSIONS.items()):
            if now - session["created"] <= CAST_MAX_AGE:
                continue
            if cast_id == CAST_CURRENT_ID:
                CAST_CURRENT_ID = None
            _drop_session(session)

        if len(CAST_SESSIONS) > CAST_MAX_SESSIONS:
            ordered = sorted(CAST_SESSIONS.values(), key=lambda s: s["created"])
            for session in ordered[:len(CAST_SESSIONS) - CAST_MAX_SESSIONS]:
                if session["id"] == CAST_CURRENT_ID:
                    continue
                _drop_session(session)

        # Remove orphaned temp files left by a previous server run.
        cutoff = now - CAST_MAX_AGE
        try:
            for entry in os.listdir(CAST_FOLDER):
                path = os.path.join(CAST_FOLDER, entry)
                if os.path.isfile(path) and os.path.getmtime(path) < cutoff:
                    os.remove(path)
        except OSError:
            pass


def _add_range(ranges, start, end):
    """Add a byte range and merge it with existing ranges."""
    merged = []
    for range_start, range_end in sorted(ranges + [[start, end]]):
        if merged and range_start <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], range_end)
        else:
            merged.append([range_start, range_end])
    ranges[:] = merged


def _range_covers(ranges, start, end):
    """Return True when the whole [start, end) range is available."""
    return any(s <= start and end <= e for s, e in ranges)


def _range_overlaps(ranges, start, end):
    """Return True when [start, end) overlaps an existing range."""
    return any(start < e and s < end for s, e in ranges)


def _active_cast_for(filename):
    """Find an upload that is still receiving data for this file."""
    base = os.path.basename(filename)
    with CAST_LOCK:
        for session in CAST_SESSIONS.values():
            if session["filename"] == base and session["status"] == "uploading":
                return session
    return None


def _active_cast_names():
    """Names of files that are still being received from another device."""
    with CAST_LOCK:
        return {
            session["filename"]
            for session in CAST_SESSIONS.values()
            if session["status"] == "uploading"
        }


def _cast_payload(session):
    """Serialize a cast session for the browser."""
    if not session:
        return None
    size = session["size"] or 0
    received = session["received"]
    percent = round(received * 100.0 / size, 1) if size else 0
    return {
        "id": session["id"],
        "filename": session["filename"],
        "size": size,
        "size_formatted": format_size(size),
        "received": received,
        "received_formatted": format_size(received),
        "percent": percent,
        "status": session["status"],
        "playable": session["playable"],
        "sender_id": session["sender_id"],
        "url": f"/stream/{quote(session['filename'])}",
        "created": session["created"],
    }


def _parse_byte_range(range_header, size):
    """Parse a single HTTP byte range. Returns None, a tuple, or 'invalid'."""
    if not range_header or not range_header.startswith("bytes="):
        return None
    spec = range_header[6:].split(",", 1)[0].strip()
    if "-" not in spec:
        return "invalid"
    start_text, end_text = spec.split("-", 1)
    try:
        if start_text == "":
            suffix = int(end_text)
            if suffix <= 0:
                return "invalid"
            start = max(size - suffix, 0)
            end = size - 1
        else:
            start = int(start_text)
            end = int(end_text) if end_text else size - 1
            end = min(end, size - 1)
        if start < 0 or start >= size or start > end:
            return "invalid"
        return start, end
    except ValueError:
        return "invalid"


def _range_stream(session, path, start, length):
    """Yield the requested bytes, waiting while the phone is still sending."""
    end = start + length
    position = start
    deadline = time.time() + 15 * 60

    try:
        handle = open(path, "rb")
    except OSError:
        return

    with handle:
        while position < end:
            if time.time() > deadline:
                break

            available_end = None
            with session["lock"]:
                for range_start, range_end in session["ranges"]:
                    if range_start <= position < range_end:
                        available_end = min(range_end, end)
                        break
                status = session["status"]

            if available_end is None:
                if status != "uploading":
                    break
                time.sleep(0.05)
                continue

            handle.seek(position)
            data = handle.read(min(256 * 1024, available_end - position))
            if not data:
                time.sleep(0.05)
                continue
            position += len(data)
            yield data


def _progressive_response(session, path, mimetype):
    """Serve a video while it is still being streamed from the phone."""
    size = session["size"]
    start, end = 0, size - 1
    status_code = 200
    content_range = None

    parsed = _parse_byte_range(request.headers.get("Range"), size)
    if parsed == "invalid":
        return Response(
            status=416,
            headers={
                "Content-Range": f"bytes */{size}",
                "Accept-Ranges": "bytes",
            }
        )
    if parsed:
        start, end = parsed
        status_code = 206
        content_range = f"bytes {start}-{end}/{size}"

    length = end - start + 1
    headers = {
        "Accept-Ranges": "bytes",
        "Content-Length": str(length),
        "Content-Type": mimetype,
        "Cache-Control": "no-cache",
    }
    if content_range:
        headers["Content-Range"] = content_range

    if request.method == "HEAD":
        return Response(status=status_code, headers=headers)

    return Response(
        _range_stream(session, path, start, length),
        status=status_code,
        headers=headers,
        direct_passthrough=True
    )


@main.route("/")
def index():
    """Render the main page."""
    ip = get_local_ip()
    url = f"http://{ip}:{PORT}"
    qr_code = generate_qr_code(url)
    stats = get_storage_stats()
    active = _active_cast_names()
    files = [f for f in list_shared_files() if f["name"] not in active]
    return render_template(
        "index.html", 
        files=files, 
        ip=ip, 
        port=PORT,
        qr_code=qr_code, 
        stats=stats
    )


@main.route("/upload", methods=["POST"])
def upload_files():
    """Handle file uploads."""
    uploaded = 0
    for file in request.files.getlist("files"):
        if file.filename.strip():
            safe_name = sanitize_filename(file.filename)
            file.save(os.path.join(SHARED_FOLDER, safe_name))
            uploaded += 1
    return jsonify({"success": True, "uploaded": uploaded})


@main.route("/download/<path:filename>")
def download(filename):
    """Download a file."""
    full_path = _safe_shared_path(filename)
    if not full_path:
        abort(403)
    if not os.path.isfile(full_path):
        abort(404)
    return send_from_directory(SHARED_FOLDER, filename, as_attachment=True)


@main.route("/stream/<path:filename>")
def stream_file(filename):
    """Stream a file with HTTP range support so videos can seek."""
    full_path = _safe_shared_path(filename)
    if not full_path:
        abort(403)
    if not os.path.isfile(full_path):
        abort(404)

    mimetype = mimetypes.guess_type(filename)[0] or 'application/octet-stream'

    active_cast = _active_cast_for(filename)
    if active_cast:
        return _progressive_response(active_cast, full_path, mimetype)

    response = send_from_directory(
        SHARED_FOLDER, filename, mimetype=mimetype, conditional=True
    )
    response.headers["Accept-Ranges"] = "bytes"
    response.headers["Cache-Control"] = "no-cache"
    return response


@main.route("/watch/<path:filename>")
def watch(filename):
    """Full-screen player page for a shared video."""
    full_path = _safe_shared_path(filename)
    if not full_path or not os.path.isfile(full_path):
        abort(404)

    extension = os.path.splitext(filename)[1].lower()
    return render_template(
        "player.html",
        filename=os.path.basename(filename),
        size=format_size(os.path.getsize(full_path)),
        playable=extension in BROWSER_VIDEO_EXTENSIONS,
        stream_url=f"/stream/{quote(filename)}",
        download_url=f"/download/{quote(filename)}"
    )


@main.route("/cast/begin", methods=["POST"])
def cast_begin():
    """Start a new phone -> PC video stream."""
    data = request.get_json(silent=True) or {}
    filename = data.get("filename")
    sender_id = str(data.get("device_id") or "")[:120]

    if not isinstance(filename, str) or not filename.strip():
        return jsonify({"success": False, "error": "A video file is required"}), 400

    filename = sanitize_filename(os.path.basename(filename.strip()))
    extension = os.path.splitext(filename)[1].lower()
    if extension not in VIDEO_EXTENSIONS:
        return jsonify({"success": False, "error": "Only video files can be streamed"}), 400

    try:
        size = int(data.get("size", 0))
    except (TypeError, ValueError):
        size = 0
    if size <= 0 or size > MAX_CONTENT_LENGTH:
        return jsonify({"success": False, "error": "Invalid video size"}), 400

    _cleanup_casts()

    cast_id = uuid.uuid4().hex
    global CAST_CURRENT_ID
    with CAST_LOCK:
        # Reserve the final name up front so the player and the file list can
        # use one URL from the first byte to the last byte.
        filename = _unique_shared_name(filename)
        path = os.path.join(SHARED_FOLDER, filename)
        try:
            with open(path, "wb"):
                pass
        except OSError:
            return jsonify({"success": False, "error": "Could not start the stream"}), 500

        session = {
            "id": cast_id,
            "filename": filename,
            "path": path,
            "size": size,
            "received": 0,
            "ranges": [],
            "status": "uploading",
            "playable": extension in BROWSER_VIDEO_EXTENSIONS,
            "sender_id": sender_id,
            "created": time.time(),
            "lock": threading.Lock(),
        }
        CAST_SESSIONS[cast_id] = session
        CAST_CURRENT_ID = cast_id

    return jsonify({
        "success": True,
        "cast_id": cast_id,
        "filename": filename,
        "url": f"/stream/{quote(filename)}",
        "chunk_size": 4 * 1024 * 1024,
    })


@main.route("/cast/chunk/<cast_id>", methods=["POST"])
def cast_chunk(cast_id):
    """Append one chunk to an in-progress cast."""
    session = CAST_SESSIONS.get(cast_id)
    if not session:
        return jsonify({"success": False, "error": "Stream not found"}), 404

    try:
        offset = int(request.headers.get("X-Cast-Offset", "-1"))
    except (TypeError, ValueError):
        offset = -1

    data = request.get_data(cache=False)
    if not data:
        return jsonify({"success": False, "error": "Empty chunk"}), 400

    end = offset + len(data)
    if offset < 0 or end > session["size"]:
        return jsonify({"success": False, "error": "Chunk is outside the file"}), 400

    with session["lock"]:
        if session["status"] != "uploading":
            return jsonify({"success": False, "error": "Stream is already complete"}), 409

        # Retried chunks are harmless once their bytes are already stored.
        if _range_covers(session["ranges"], offset, end):
            return jsonify({
                "success": True,
                "received": session["received"],
                "size": session["size"],
                "percent": round(session["received"] * 100.0 / session["size"], 1),
            })
        if _range_overlaps(session["ranges"], offset, end):
            return jsonify({"success": False, "error": "Chunk overlaps existing data"}), 409

        try:
            with open(session["path"], "r+b") as handle:
                handle.seek(offset)
                handle.write(data)
                handle.flush()
        except OSError:
            return jsonify({"success": False, "error": "Could not write the video"}), 500

        _add_range(session["ranges"], offset, end)
        session["received"] += len(data)
        received = session["received"]

    return jsonify({
        "success": True,
        "received": received,
        "size": session["size"],
        "percent": round(received * 100.0 / session["size"], 1),
    })


@main.route("/cast/finish/<cast_id>", methods=["POST"])
def cast_finish(cast_id):
    """Move a completed cast into the shared folder."""
    session = CAST_SESSIONS.get(cast_id)
    if not session:
        return jsonify({"success": False, "error": "Stream not found"}), 404

    global CAST_CURRENT_ID
    if session["status"] == "ready":
        return jsonify({"success": True, "cast": _cast_payload(session)})

    with session["lock"]:
        if session["received"] != session["size"] or not _range_covers(
            session["ranges"], 0, session["size"]
        ):
            return jsonify({
                "success": False,
                "error": "The video upload is not complete",
                "received": session["received"],
                "size": session["size"],
            }), 400

        session["status"] = "ready"
        CAST_CURRENT_ID = cast_id

    return jsonify({"success": True, "cast": _cast_payload(session)})


@main.route("/cast/cancel/<cast_id>", methods=["POST"])
def cast_cancel(cast_id):
    """Cancel an in-progress cast."""
    global CAST_CURRENT_ID
    with CAST_LOCK:
        session = CAST_SESSIONS.pop(cast_id, None)
        if CAST_CURRENT_ID == cast_id:
            CAST_CURRENT_ID = None
    if session:
        _remove_upload(session)
    return jsonify({"success": True})


@main.route("/cast/current")
def cast_current():
    """Return the latest cast so other devices can start playing."""
    _cleanup_casts()
    with CAST_LOCK:
        session = CAST_SESSIONS.get(CAST_CURRENT_ID)
        if session is None and CAST_SESSIONS:
            session = max(CAST_SESSIONS.values(), key=lambda s: s["created"])
        payload = _cast_payload(session)
    return jsonify({"cast": payload})


@main.route("/delete/<path:filename>", methods=["DELETE"])
def delete_file(filename):
    """Delete a file."""
    full_path = _safe_shared_path(filename)
    if not full_path:
        return jsonify({"success": False, "error": "Access denied"}), 403
    if not os.path.isfile(full_path):
        return jsonify({"success": False, "error": "File not found"}), 404
    
    try:
        os.remove(full_path)
        return jsonify({"success": True})
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500


@main.route("/rename", methods=["POST"])
def rename_file():
    """Rename a file."""
    data = request.json
    old_name = data.get("old_name", "").strip()
    new_name = data.get("new_name", "").strip()
    
    if not old_name or not new_name:
        return jsonify({"success": False, "error": "Invalid names"}), 400
    
    old_path = _safe_shared_path(old_name)
    new_path = _safe_shared_path(sanitize_filename(new_name))
    
    if not old_path or not new_path:
        return jsonify({"success": False, "error": "Access denied"}), 403
    if not os.path.isfile(old_path):
        return jsonify({"success": False, "error": "File not found"}), 404
    if os.path.exists(new_path):
        return jsonify({"success": False, "error": "A file with that name already exists"}), 400
    
    try:
        os.rename(old_path, new_path)
        return jsonify({"success": True})
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500


@main.route("/stats")
def get_stats():
    """Get storage statistics."""
    return jsonify(get_storage_stats())
