/* ============================================
   HAM SEDA
   FIREBASE + WEBRTC VOICE ENGINE
============================================ */


/* ============================================
   FIREBASE IMPORTS
============================================ */

import {
    initializeApp
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";


import {
    getDatabase,
    ref,
    get,
    set,
    update,
    remove,
    push,
    onValue,
    onChildAdded,
    runTransaction,
    serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";


import {
    getAuth,
    signInAnonymously
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";



/* ============================================
   FIREBASE CONFIG
============================================ */

const firebaseConfig = {

    apiKey: "AIzaSyDgpPkb_vg2w2dLk4B4ekv7VDitYxpQpwE",

    authDomain: "mench-plus.firebaseapp.com",

    databaseURL: "https://mench-plus-default-rtdb.firebaseio.com",

    projectId: "mench-plus",

    storageBucket: "mench-plus.firebasestorage.app",

    messagingSenderId: "683556961320",

    appId: "1:683556961320:web:0d3ea097170fe8b597891d",

    measurementId: "G-YPS78R8QLE"

};



/* ============================================
   INITIALIZATION
============================================ */

const app = initializeApp(firebaseConfig);

const db = getDatabase(app);

const auth = getAuth(app);



/* ============================================
   DOM
============================================ */

const $ = id => document.getElementById(id);

const remoteAudio = $("remoteAudio");



/* ============================================
   GLOBAL STATE
============================================ */

let localStream = null;

let peer = null;

let roomId = null;

let role = null;

let connected = false;

let ending = false;

let remoteDescriptionReady = false;

let pendingCandidates = [];

let unsubscribeFunctions = [];

let roomStatusUnsubscribe = null;



/* ============================================
   WEBRTC CONFIG
============================================ */

const rtcConfig = {

    iceServers: [

        {
            urls: "stun:stun.l.google.com:19302"
        }

    ]

};



/* ============================================
   STATUS
============================================ */

function setStatus(message, active = false) {

    $("statusText").textContent = message;

    $("statusDot").classList.toggle(
        "live",
        active
    );

    $("voiceStage").classList.toggle(
        "active",
        active
    );

}


function showError(message) {

    $("errorText").textContent = message || "";

}


function showCallUI() {

    $("startActions").hidden = true;

    $("callActions").hidden = false;

}


function showStartUI() {

    $("startActions").hidden = false;

    $("callActions").hidden = true;

    $("roomLinkBox").hidden = true;

}



/* ============================================
   AUTHENTICATION
============================================ */

async function authenticate() {

    if (!auth.currentUser) {

        await signInAnonymously(auth);

    }

    return auth.currentUser;

}



/* ============================================
   MICROPHONE
============================================ */

async function getMicrophone() {

    if (!navigator.mediaDevices?.getUserMedia) {

        throw new Error(
            "برای دسترسی به میکروفون باید از HTTPS استفاده کنی."
        );

    }

    return navigator.mediaDevices.getUserMedia({

        audio: {

            echoCancellation: true,

            noiseSuppression: true,

            autoGainControl: true

        },

        video: false

    });

}



/* ============================================
   CLEAN LISTENERS
============================================ */

function clearListeners() {

    unsubscribeFunctions.forEach(unsubscribe => {

        try {

            unsubscribe();

        } catch {}

    });

    unsubscribeFunctions = [];

}



/* ============================================
   ROOM STATUS LISTENER
============================================ */

function listenRoomStatus() {

    const statusRef = ref(
        db,
        `rooms/${roomId}/status`
    );

    roomStatusUnsubscribe = onValue(
        statusRef,
        snapshot => {

            if (
                snapshot.val() === "ended" &&
                !ending
            ) {

                endCall(false);

            }

        }
    );

    unsubscribeFunctions.push(
        roomStatusUnsubscribe
    );

}



/* ============================================
   PEER CREATION
============================================ */

function createPeer() {

    peer = new RTCPeerConnection(rtcConfig);


    localStream.getTracks().forEach(track => {

        peer.addTrack(
            track,
            localStream
        );

    });



    /* REMOTE AUDIO */

    peer.ontrack = event => {

        if (event.streams && event.streams[0]) {

            remoteAudio.srcObject = event.streams[0];

            remoteAudio.play().catch(() => {

                $("callCaption").textContent =
                    "برای پخش صدای مخاطب روی صفحه ضربه بزن.";

            });

        }

    };



    /* ICE CANDIDATE */

    peer.onicecandidate = async event => {

        if (!event.candidate || !roomId) return;

        const candidatePath = role === "caller"
            ? "callerCandidates"
            : "calleeCandidates";

        try {

            const candidateRef = push(
                ref(
                    db,
                    `rooms/${roomId}/${candidatePath}`
                )
            );

            await set(
                candidateRef,
                event.candidate.toJSON()
            );

        } catch (error) {

            console.error(
                "ICE write error:",
                error
            );

        }

    };



    /* CONNECTION STATE */

    peer.onconnectionstatechange = () => {

        if (!peer) return;

        const state = peer.connectionState;


        if (state === "connected") {

            connected = true;

            setStatus(
                "تماس برقرار است",
                true
            );

            $("callTitle").textContent =
                "به تماس متصل شدی";

            $("callCaption").textContent =
                "ارتباط صوتی برقرار است.";

        }


        if (state === "failed") {

            setStatus("اتصال ناموفق بود");

            showError(
                "اتصال برقرار نشد. ممکن است TURN Server نیاز باشد."
            );

        }


        if (state === "disconnected") {

            setStatus("ارتباط ناپایدار است");

        }


        if (state === "closed") {

            setStatus("تماس پایان یافت");

        }

    };

}



/* ============================================
   REMOTE ICE CANDIDATES
============================================ */

async function addRemoteCandidate(candidateData) {

    if (!peer) return;

    const candidate = new RTCIceCandidate(
        candidateData
    );

    if (!remoteDescriptionReady) {

        pendingCandidates.push(candidate);

        return;

    }

    try {

        await peer.addIceCandidate(candidate);

    } catch (error) {

        console.error(
            "ICE candidate error:",
            error
        );

    }

}



async function flushPendingCandidates() {

    if (!peer || !remoteDescriptionReady) return;

    const candidates = [...pendingCandidates];

    pendingCandidates = [];

    for (const candidate of candidates) {

        try {

            await peer.addIceCandidate(candidate);

        } catch (error) {

            console.error(
                "Pending ICE error:",
                error
            );

        }

    }

}



/* ============================================
   LISTEN REMOTE CANDIDATES
============================================ */

function listenRemoteCandidates() {

    const remotePath = role === "caller"
        ? "calleeCandidates"
        : "callerCandidates";


    const candidatesRef = ref(
        db,
        `rooms/${roomId}/${remotePath}`
    );


    const unsubscribe = onChildAdded(
        candidatesRef,
        async snapshot => {

            await addRemoteCandidate(
                snapshot.val()
            );

        }
    );


    unsubscribeFunctions.push(unsubscribe);

}



/* ============================================
   CREATE OFFER
============================================ */

async function createOffer() {

    if (!peer) return;

    try {

        setStatus("در حال برقراری تماس...");


        const offer = await peer.createOffer();


        await peer.setLocalDescription(offer);


        await set(
            ref(
                db,
                `rooms/${roomId}/offer`
            ),
            {

                type: offer.type,

                sdp: offer.sdp

            }
        );


        const answerRef = ref(
            db,
            `rooms/${roomId}/answer`
        );


        let answerApplied = false;


        const unsubscribe = onValue(
            answerRef,
            async snapshot => {

                if (answerApplied || !peer) return;

                const answer = snapshot.val();

                if (!answer) return;

                if (peer.signalingState !== "have-local-offer") {
                    return;
                }

                try {

                    answerApplied = true;

                    await peer.setRemoteDescription(
                        new RTCSessionDescription(answer)
                    );

                    remoteDescriptionReady = true;

                    await flushPendingCandidates();

                } catch (error) {

                    answerApplied = false;

                    console.error(
                        "Answer error:",
                        error
                    );

                }

            }
        );


        unsubscribeFunctions.push(unsubscribe);


    } catch (error) {

        console.error(error);

        showError(
            "ساخت ارتباط ناموفق بود."
        );

    }

}



/* ============================================
   CREATE ROOM
============================================ */

async function createRoom() {

    if (roomId) return;

    showError("");

    try {

        setStatus("در حال آماده‌سازی...");


        await authenticate();


        localStream = await getMicrophone();


        role = "caller";


        const roomRef = push(
            ref(db, "rooms")
        );


        roomId = roomRef.key;


        await set(roomRef, {

            createdAt: Date.now(),

            caller: auth.currentUser.uid,

            joined: false,

            status: "waiting"

        });


        createPeer();

        listenRemoteCandidates();

        listenRoomStatus();


        const inviteLink =
            `${location.origin}${location.pathname}#room=${roomId}`;


        $("roomLink").value = inviteLink;

        $("roomLinkBox").hidden = false;


        showCallUI();


        $("callTitle").textContent =
            "منتظر نفر دوم...";


        $("callCaption").textContent =
            "لینک دعوت را برای دوستت بفرست.";


        setStatus("اتاق آماده است");


        history.replaceState(
            null,
            "",
            `#room=${roomId}`
        );


        const joinedRef = ref(
            db,
            `rooms/${roomId}/joined`
        );


        let offerStarted = false;


        const unsubscribe = onValue(
            joinedRef,
            async snapshot => {

                if (
                    snapshot.val() === true &&
                    !offerStarted
                ) {

                    offerStarted = true;

                    await createOffer();

                }

            }
        );


        unsubscribeFunctions.push(unsubscribe);


    } catch (error) {

        console.error(error);

        showError(error.message);

        await cleanupLocalResources();

        setStatus("آماده شروع تماس");

    }

}



/* ============================================
   JOIN ROOM
============================================ */

async function joinRoom(id) {

    if (roomId) return;

    showError("");

    try {

        setStatus("در حال ورود به اتاق...");


        await authenticate();


        localStream = await getMicrophone();


        roomId = id;

        role = "callee";


        const roomRef = ref(
            db,
            `rooms/${roomId}`
        );


        const roomSnapshot = await get(roomRef);


        if (!roomSnapshot.exists()) {

            throw new Error(
                "اتاق موردنظر پیدا نشد."
            );

        }


        const roomData = roomSnapshot.val();


        if (roomData.status !== "waiting") {

            throw new Error(
                "این اتاق دیگر فعال نیست."
            );

        }


        if (roomData.caller === auth.currentUser.uid) {

            throw new Error(
                "نمی‌توانی با همان حساب وارد اتاق خودت شوی."
            );

        }


        const joinedRef = ref(
            db,
            `rooms/${roomId}/joined`
        );


        const transaction = await runTransaction(
            joinedRef,
            current => {

                if (current === true) {

                    return;

                }

                return true;

            },
            {
                applyLocally: false
            }
        );


        if (!transaction.committed) {

            throw new Error(
                "ظرفیت اتاق تکمیل شده است."
            );

        }


        createPeer();

        listenRemoteCandidates();

        listenRoomStatus();


        const offerRef = ref(
            db,
            `rooms/${roomId}/offer`
        );


        const offerSnapshot = await get(offerRef);


        if (!offerSnapshot.exists()) {

            throw new Error(
                "اطلاعات تماس هنوز آماده نیست."
            );

        }


        const offer = offerSnapshot.val();


        await peer.setRemoteDescription(
            new RTCSessionDescription(offer)
        );


        remoteDescriptionReady = true;


        await flushPendingCandidates();


        const answer = await peer.createAnswer();


        await peer.setLocalDescription(answer);


        await set(
            ref(
                db,
                `rooms/${roomId}/answer`
            ),
            {

                type: answer.type,

                sdp: answer.sdp

            }
        );


        await update(roomRef, {

            status: "connected"

        });


        showCallUI();


        $("roomLinkBox").hidden = true;


        $("callTitle").textContent =
            "در حال اتصال...";


        $("callCaption").textContent =
            "در حال برقراری ارتباط صوتی.";


        setStatus("در حال اتصال...");


        history.replaceState(
            null,
            "",
            `#room=${roomId}`
        );


    } catch (error) {

        console.error(error);

        showError(error.message);


        await cleanupLocalResources();


        roomId = null;

        role = null;


        setStatus("ورود ناموفق");

    }

}



/* ============================================
   CLEANUP LOCAL RESOURCES
============================================ */

async function cleanupLocalResources() {

    clearListeners();


    if (peer) {

        peer.ontrack = null;

        peer.onicecandidate = null;

        peer.close();

        peer = null;

    }


    if (localStream) {

        localStream.getTracks().forEach(track => {

            track.stop();

        });

        localStream = null;

    }


    remoteAudio.pause();

    remoteAudio.srcObject = null;


    pendingCandidates = [];

    remoteDescriptionReady = false;

    connected = false;

}



/* ============================================
   END CALL
============================================ */

async function endCall(notify = true) {

    if (ending) return;

    ending = true;


    try {

        const currentRoom = roomId;

        const currentRole = role;


        if (notify && currentRoom) {

            await update(
                ref(db, `rooms/${currentRoom}`),
                {

                    status: "ended",

                    endedAt: Date.now()

                }
            );

        }


        await cleanupLocalResources();


        if (
            currentRoom &&
            currentRole === "caller"
        ) {

            await remove(
                ref(db, `rooms/${currentRoom}`)
            );

        }


        roomId = null;

        role = null;


        $("callTitle").textContent =
            "تماس پایان یافت";


        $("callCaption").textContent =
            "برای شروع تماس جدید، اتاق بساز.";


        $("micBtn").textContent =
            "قطع میکروفون";


        $("micBtn").classList.remove("muted");


        showStartUI();


        setStatus("تماس پایان یافت");


        history.replaceState(
            null,
            "",
            location.pathname
        );


    } catch (error) {

        console.error(
            "End call error:",
            error
        );

        showError(
            "خطا هنگام پایان تماس."
        );

    } finally {

        ending = false;

    }

}



/* ============================================
   MICROPHONE BUTTON
============================================ */

$("micBtn").addEventListener(
    "click",
    () => {

        if (!localStream) return;


        const audioTracks =
            localStream.getAudioTracks();


        if (!audioTracks.length) return;


        const track = audioTracks[0];


        track.enabled = !track.enabled;


        $("micBtn").textContent = track.enabled
            ? "قطع میکروفون"
            : "وصل میکروفون";


        $("micBtn").classList.toggle(
            "muted",
            !track.enabled
        );

    }
);



/* ============================================
   COPY INVITE LINK
============================================ */

$("copyBtn").addEventListener(
    "click",
    async () => {

        const link = $("roomLink").value;


        try {

            await navigator.clipboard.writeText(link);


            $("copyBtn").textContent =
                "کپی شد ✓";


        } catch {

            $("roomLink").select();

            document.execCommand("copy");

            $("copyBtn").textContent =
                "کپی شد ✓";

        }


        setTimeout(() => {

            $("copyBtn").textContent = "کپی";

        }, 2000);

    }
);



/* ============================================
   CREATE BUTTON
============================================ */

$("createBtn").addEventListener(
    "click",
    createRoom
);



/* ============================================
   JOIN BUTTON
============================================ */

$("joinBtn").addEventListener(
    "click",
    () => {

        const link = prompt(
            "لینک دعوت را وارد کن:"
        );


        if (!link) return;


        try {

            const url = new URL(
                link,
                location.href
            );


            const id = new URLSearchParams(
                url.hash.slice(1)
            ).get("room");


            if (!id) {

                throw new Error(
                    "لینک دعوت معتبر نیست."
                );

            }


            joinRoom(id);


        } catch (error) {

            showError(error.message);

        }

    }
);



/* ============================================
   END BUTTON
============================================ */

$("endBtn").addEventListener(
    "click",
    () => endCall(true)
);



/* ============================================
   INITIALIZATION
============================================ */

async function initialize() {

    try {

        await authenticate();


        const roomFromUrl = new URLSearchParams(
            location.hash.slice(1)
        ).get("room");


        if (roomFromUrl) {

            await joinRoom(roomFromUrl);

        }


    } catch (error) {

        console.error(error);

        showError(
            "اتصال به Firebase ناموفق بود: " +
            error.message
        );

    }

}


initialize();
