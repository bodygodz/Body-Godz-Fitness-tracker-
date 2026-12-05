/* Video calls between a trainer and their client.
   Peer to peer WebRTC: camera and mic go browser to browser (encrypted),
   Supabase only carries the "ring" (public.video_calls) and the call setup
   messages (a private Realtime channel "call:<id>" that only the two people
   on the call can join). Nothing is recorded.
   This file holds the rules (who calls whom, which status changes are
   allowed, copy) and the WebRTC engine. index.html wires it to Supabase. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.VideoCall = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Public STUN servers (no account). They let two browsers find a direct
  // path. The page asks get-turn-credentials for short-lived TURN servers
  // (Cloudflare) and falls back to this list if that key is not set yet.
  var ICE_SERVERS = [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
    { urls: "stun:stun.cloudflare.com:3478" }
  ];

  var RING_MS = 30000;
  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var DONE = ["declined", "cancelled", "missed", "ended"];

  var COPY = {
    button: "Video call",
    buttonLabel: "Start a video call",
    calling: "Calling\u2026",
    ringing: "is video calling you",
    join: "Join",
    decline: "Decline",
    connecting: "Connecting\u2026",
    reconnecting: "Reconnecting\u2026",
    declined: "Call declined",
    missed: "No answer",
    cancelled: "Call cancelled",
    ended: "Call ended",
    failed: "The call couldn't connect. The network may be blocking video. Try Wi-Fi, then call again.",
    noMedia: "Allow camera and microphone to make a video call.",
    noCamera: "No camera or microphone was found.",
    inUse: "Your camera is being used by another app. Close it and try again.",
    unsupported: "This browser can't make video calls. Try Safari or Chrome.",
    insecure: "Video calls need the secure app link (https).",
    mute: "Mute",
    unmute: "Unmute",
    camOff: "Camera off",
    camOn: "Camera on",
    flip: "Flip camera",
    end: "End call",
    callsToggle: "Video calls",
    callsHint: "Alert me when my trainer or client video calls me"
  };

  function isUuid(id) {
    return UUID_RE.test(String(id || ""));
  }

  function topicFor(callId) {
    return isUuid(callId) ? "call:" + String(callId).toLowerCase() : "";
  }

  // pair: { trainerId, clientAccountId, conversationId }. Returns the other
  // person, or null when `me` is not one of the two.
  function peerFor(pair, me) {
    if (!pair || !me || !pair.conversationId) return null;
    if (pair.trainerId === me && pair.clientAccountId) return { id: pair.clientAccountId, myRole: "trainer", peerRole: "client" };
    if (pair.clientAccountId === me && pair.trainerId) return { id: pair.trainerId, myRole: "client", peerRole: "trainer" };
    return null;
  }

  // Mirrors public.cgf_set_call_status() so the page never asks for a
  // change the server would refuse.
  function canSetStatus(me, call, next) {
    if (!call || !me) return false;
    if (me !== call.caller_id && me !== call.callee_id) return false;
    var from = call.status;
    if (DONE.indexOf(from) >= 0) return false;
    if (from === "ringing") {
      if (next === "active" || next === "declined") return me === call.callee_id;
      if (next === "cancelled") return me === call.caller_id;
      return next === "missed" || next === "ended";
    }
    if (from === "active") return next === "ended";
    return false;
  }

  function isDone(status) {
    return DONE.indexOf(status) >= 0;
  }

  // Should this row ring on my screen right now?
  function isLiveRing(call, me, now) {
    if (!call || !me || call.status !== "ringing" || call.callee_id !== me) return false;
    var at = Date.parse(call.created_at);
    if (!isFinite(at)) return false;
    var t = Number(now) || Date.now();
    return t - at < RING_MS && t - at > -60000;
  }

  // ...?call=<uuid>#coach (from a push or an email link).
  function callIdFromUrl(href) {
    try {
      var u = new URL(String(href || ""), "https://curlygurlfitness.app/");
      var id = u.searchParams.get("call") || "";
      if (!id && u.hash) {
        var q = u.hash.indexOf("?");
        if (q >= 0) id = new URLSearchParams(u.hash.slice(q + 1)).get("call") || "";
      }
      return isUuid(id) ? id.toLowerCase() : "";
    } catch (e) {
      return "";
    }
  }

  function endCopy(status, byMe) {
    if (status === "declined") return byMe ? COPY.ended : COPY.declined;
    if (status === "missed") return COPY.missed;
    if (status === "cancelled") return byMe ? COPY.ended : COPY.cancelled;
    return COPY.ended;
  }

  function fmtDuration(ms) {
    var s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    var pad = function (n) { return (n < 10 ? "0" : "") + n; };
    return (h ? h + ":" + pad(m) : String(m)) + ":" + pad(sec);
  }

  function mediaConstraints(facing) {
    return {
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: { facingMode: facing === "environment" ? "environment" : "user", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } }
    };
  }

  function mediaErrorMessage(err) {
    var name = String((err && err.name) || "");
    if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") return COPY.noMedia;
    if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") return COPY.noCamera;
    if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") return COPY.inUse;
    return COPY.noMedia;
  }

  // env: { secure, hasMedia, hasRtc }
  function support(env) {
    var e = env || {};
    if (!e.secure) return { ok: false, message: COPY.insecure };
    if (!e.hasMedia || !e.hasRtc) return { ok: false, message: COPY.unsupported };
    return { ok: true, message: "" };
  }

  // Only well-formed signaling messages get through.
  function cleanSignal(msg) {
    if (!msg || typeof msg !== "object") return null;
    var type = String(msg.type || "");
    if (type === "ready" || type === "bye" || type === "decline") return { type: type, from: String(msg.from || "") };
    if (type === "offer" || type === "answer") {
      var sdp = String(msg.sdp || "");
      if (!sdp || sdp.length > 20000) return null;
      return { type: type, sdp: sdp, from: String(msg.from || "") };
    }
    if (type === "ice") {
      var c = msg.candidate;
      if (!c || typeof c !== "object" || typeof c.candidate !== "string" || c.candidate.length > 2000) return null;
      return {
        type: "ice",
        from: String(msg.from || ""),
        candidate: { candidate: c.candidate, sdpMid: c.sdpMid == null ? null : String(c.sdpMid), sdpMLineIndex: c.sdpMLineIndex == null ? null : Number(c.sdpMLineIndex) }
      };
    }
    return null;
  }

  /* WebRTC engine. The caller makes the offer once the callee says "ready".
     opts: { role: "caller"|"callee", localStream, send(msg), onRemote(stream),
             onState(state), iceServers, RTCPeerConnection } */
  function Engine(opts) {
    var o = opts || {};
    var self = this;
    var RTC = o.RTCPeerConnection || (typeof RTCPeerConnection !== "undefined" ? RTCPeerConnection : null);
    if (!RTC) throw new Error(COPY.unsupported);
    this.role = o.role === "callee" ? "callee" : "caller";
    this.send = typeof o.send === "function" ? o.send : function () {};
    this.onRemote = typeof o.onRemote === "function" ? o.onRemote : function () {};
    this.onState = typeof o.onState === "function" ? o.onState : function () {};
    this.pending = [];
    this.closed = false;
    this.offering = false;
    this.restarts = 0;
    this.remoteStream = null;
    this.pc = new RTC({ iceServers: o.iceServers || ICE_SERVERS, bundlePolicy: "max-bundle" });
    var pc = this.pc;
    if (o.localStream) o.localStream.getTracks().forEach(function (t) { pc.addTrack(t, o.localStream); });
    pc.ontrack = function (e) {
      var stream = (e.streams && e.streams[0]) || null;
      if (!stream && typeof MediaStream !== "undefined") {
        if (!self.remoteStream) self.remoteStream = new MediaStream();
        self.remoteStream.addTrack(e.track);
        stream = self.remoteStream;
      }
      self.remoteStream = stream;
      self.onRemote(stream);
    };
    pc.onicecandidate = function (e) {
      if (!e.candidate || self.closed) return;
      var c = typeof e.candidate.toJSON === "function" ? e.candidate.toJSON() : e.candidate;
      self.send({ type: "ice", candidate: { candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex } });
    };
    var report = function () {
      if (self.closed) return;
      var st = pc.connectionState || ({ checking: "connecting", completed: "connected" }[pc.iceConnectionState] || pc.iceConnectionState);
      self.onState(st);
      if (st === "failed" && self.role === "caller" && self.restarts < 2) {
        self.restarts += 1;
        self.makeOffer(true).catch(function () {});
      }
    };
    pc.onconnectionstatechange = report;
    if (!("connectionState" in pc)) pc.oniceconnectionstatechange = report;
  }

  Engine.prototype.makeOffer = function (restart) {
    var self = this;
    var pc = this.pc;
    if (this.closed) return Promise.resolve();
    if (pc.signalingState === "have-local-offer" && pc.localDescription && !restart) {
      this.send({ type: "offer", sdp: pc.localDescription.sdp });
      return Promise.resolve();
    }
    if (this.offering) return Promise.resolve();
    this.offering = true;
    return pc.createOffer(restart ? { iceRestart: true } : undefined)
      .then(function (offer) { return pc.setLocalDescription(offer); })
      .then(function () { self.send({ type: "offer", sdp: pc.localDescription.sdp }); })
      .then(function () { self.offering = false; }, function (err) { self.offering = false; throw err; });
  };

  Engine.prototype.flush = function () {
    var pc = this.pc;
    var list = this.pending.splice(0);
    return Promise.all(list.map(function (c) { return pc.addIceCandidate(c).catch(function () {}); }));
  };

  Engine.prototype.handle = function (raw) {
    var msg = cleanSignal(raw);
    var self = this;
    var pc = this.pc;
    if (!msg || this.closed) return Promise.resolve();
    if (msg.type === "ready") return this.role === "caller" ? this.makeOffer(false) : Promise.resolve();
    if (msg.type === "offer" && this.role === "callee") {
      return pc.setRemoteDescription({ type: "offer", sdp: msg.sdp })
        .then(function () { return self.flush(); })
        .then(function () { return pc.createAnswer(); })
        .then(function (answer) { return pc.setLocalDescription(answer); })
        .then(function () { self.send({ type: "answer", sdp: pc.localDescription.sdp }); });
    }
    if (msg.type === "answer" && this.role === "caller") {
      if (pc.signalingState !== "have-local-offer") return Promise.resolve();
      return pc.setRemoteDescription({ type: "answer", sdp: msg.sdp }).then(function () { return self.flush(); });
    }
    if (msg.type === "ice") {
      if (!pc.remoteDescription || !pc.remoteDescription.type) { this.pending.push(msg.candidate); return Promise.resolve(); }
      return pc.addIceCandidate(msg.candidate).catch(function () {});
    }
    return Promise.resolve();
  };

  // Swap the outgoing camera (flip front/back) without renegotiating.
  Engine.prototype.replaceVideo = function (track) {
    var senders = this.pc.getSenders ? this.pc.getSenders() : [];
    var sender = senders.filter(function (s) { return s.track && s.track.kind === "video"; })[0]
      || senders.filter(function (s) { return !s.track; })[0];
    return sender ? sender.replaceTrack(track) : Promise.resolve();
  };

  Engine.prototype.close = function () {
    if (this.closed) return;
    this.closed = true;
    try { this.pc.ontrack = null; this.pc.onicecandidate = null; this.pc.onconnectionstatechange = null; this.pc.close(); } catch (e) {}
  };

  return {
    ICE_SERVERS: ICE_SERVERS,
    RING_MS: RING_MS,
    copy: COPY,
    isUuid: isUuid,
    topicFor: topicFor,
    peerFor: peerFor,
    canSetStatus: canSetStatus,
    isDone: isDone,
    isLiveRing: isLiveRing,
    callIdFromUrl: callIdFromUrl,
    endCopy: endCopy,
    fmtDuration: fmtDuration,
    mediaConstraints: mediaConstraints,
    mediaErrorMessage: mediaErrorMessage,
    support: support,
    cleanSignal: cleanSignal,
    Engine: Engine
  };
});
