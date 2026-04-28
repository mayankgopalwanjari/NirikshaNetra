/**
 * Smart Object Interaction Dashboard
 */

// DOM Elements
const video = document.getElementById('webcam');
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const loadingOverlay = document.getElementById('loading-overlay');
const fpsCounter = document.getElementById('fps-counter');
const webcamStatus = document.getElementById('webcam-status');
const modelStatus = document.getElementById('model-status');
const detectedObjectsList = document.getElementById('detected-objects-list');
const historyList = document.getElementById('history-list');

const togglePauseBtn = document.getElementById('toggle-pause-btn');
const toggleBoxesBtn = document.getElementById('toggle-boxes-btn');

// Action Panels
const panels = {
    'person': document.getElementById('panel-person'),
    'cell phone': document.getElementById('panel-cell-phone'),
    'bottle': document.getElementById('panel-bottle'),
    'laptop': document.getElementById('panel-laptop'),
    'book': document.getElementById('panel-book'),
    'cup': document.getElementById('panel-cup')
};

// Target objects and their corresponding neon colors
const targetObjects = {
    'person': '#00ffaa',      // neon green
    'cell phone': '#ff3366',  // neon red
    'bottle': '#00e5ff',      // neon blue
    'laptop': '#00f0ff',      // neon cyan
    'book': '#ffea00',        // neon yellow
    'cup': '#ff8800'          // neon orange
};

// State
let model = null;
let isDetecting = true;
let showBoxes = true;
let lastFrameTime = performance.now();
let framesThisSecond = 0;
let lastFpsUpdateTime = performance.now();

// Detection Smoothing (Debounce)
// We will track the "presence score" of each target class.
// Score increases if detected with >0.6 conf in current frame, decreases if not.
const presenceScores = {};
const PRESENCE_THRESHOLD = 15; // frames needed to trigger action
const MAX_SCORE = 30; // max buffer

Object.keys(targetObjects).forEach(key => {
    presenceScores[key] = {
        score: 0,
        active: false,
        lastAddedToHistory: 0
    };
});

// History Tracking
const MAX_HISTORY = 10;
let historyRecords = [];

// Initialize
async function init() {
    try {
        // 1. Setup Webcam
        webcamStatus.innerText = "Requesting...";
        const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'user', width: 640, height: 480 },
            audio: false
        });
        video.srcObject = stream;
        
        // Wait for video to be ready
        await new Promise((resolve) => {
            video.onloadedmetadata = () => {
                video.play();
                resolve();
            };
        });

        // Match canvas size to video
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        
        webcamStatus.innerText = "Active";
        webcamStatus.className = "value status-ok";

        // 2. Load Model
        modelStatus.innerText = "Loading Model...";
        model = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
        
        modelStatus.innerText = "Ready";
        modelStatus.className = "value status-ok";

        // Remove loading screen
        loadingOverlay.classList.add('hidden');

        // Start detection loop
        detectFrame();

    } catch (err) {
        console.error("Error initializing:", err);
        webcamStatus.innerText = "Error/Denied";
        loadingOverlay.innerHTML = `<h2>Error starting system</h2><p>${err.message}</p>`;
    }
}

// Main Detection Loop
async function detectFrame() {
    if (!isDetecting) {
        requestAnimationFrame(detectFrame);
        return;
    }

    // FPS calculation
    const now = performance.now();
    framesThisSecond++;
    if (now - lastFpsUpdateTime > 1000) {
        fpsCounter.innerText = `${framesThisSecond} FPS`;
        framesThisSecond = 0;
        lastFpsUpdateTime = now;
    }

    if (model && video.readyState === 4) {
        // Detect objects
        const predictions = await model.detect(video);
        processPredictions(predictions);
    }

    requestAnimationFrame(detectFrame);
}

function processPredictions(predictions) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Filter relevant objects and valid confidence
    const validPredictions = predictions.filter(p => p.score > 0.4);
    
    // Track classes found in current frame (only those > 0.6 for actions)
    const currentHighConfClasses = new Set();
    
    // Sort to find top 3 by confidence
    const sorted = [...validPredictions].sort((a, b) => b.score - a.score);
    const top3 = sorted.slice(0, 3);

    // Update detected string
    const seeingStr = top3.map(p => `${p.class} (${Math.round(p.score * 100)}%)`).join(', ');
    detectedObjectsList.innerText = seeingStr || "None";

    validPredictions.forEach(prediction => {
        const isTop3 = top3.includes(prediction);
        
        if (showBoxes) {
            drawBoundingBox(prediction, isTop3);
        }

        // Logic for actions: only target objects > 0.6
        if (targetObjects[prediction.class] && prediction.score > 0.6) {
            currentHighConfClasses.add(prediction.class);
        }
    });

    // Update presence scores and trigger actions
    updateActionStates(currentHighConfClasses);
}

function drawBoundingBox(prediction, isTop3) {
    const [x, y, width, height] = prediction.bbox;
    const isTarget = targetObjects[prediction.class];
    const color = isTarget ? targetObjects[prediction.class] : '#ffffff';
    const confidenceStr = Math.round(prediction.score * 100) + '%';
    
    ctx.lineWidth = isTop3 ? 4 : 2;
    ctx.strokeStyle = color;
    ctx.globalAlpha = isTop3 ? 1.0 : 0.4;
    
    // Draw box
    ctx.beginPath();
    ctx.rect(x, y, width, height);
    ctx.stroke();
    
    // Draw label background
    ctx.fillStyle = color;
    ctx.globalAlpha = isTop3 ? 0.9 : 0.3;
    const textWidth = ctx.measureText(prediction.class + ' ' + confidenceStr).width + 10;
    ctx.fillRect(x, y - 20, textWidth + 15, 20);
    
    // Draw text
    ctx.fillStyle = '#000000';
    ctx.globalAlpha = 1.0;
    ctx.font = '14px Inter';
    ctx.fontWeight = 'bold';
    ctx.fillText(`${prediction.class} ${confidenceStr}`, x + 5, y - 5);
}

function updateActionStates(currentHighConfClasses) {
    Object.keys(presenceScores).forEach(cls => {
        const state = presenceScores[cls];
        
        if (currentHighConfClasses.has(cls)) {
            state.score = Math.min(state.score + 1, MAX_SCORE);
        } else {
            state.score = Math.max(state.score - 1, 0); // Decay score
        }

        // Trigger turning ON
        if (state.score > PRESENCE_THRESHOLD && !state.active) {
            state.active = true;
            if (panels[cls]) {
                panels[cls].classList.remove('hidden');
                panels[cls].style.display = "flex";
                
                // Start timer for study mode
                if (cls === 'book') {
                    startStudyTimer();
                }
            }
            addToHistory(cls);
        }
        
        // Trigger turning OFF (when score drops to 0, adds a bit of hysteresis)
        if (state.score === 0 && state.active) {
            state.active = false;
            if (panels[cls]) {
                panels[cls].classList.add('hidden');
                
                // Pause timer for study mode
                if (cls === 'book') {
                    stopStudyTimer();
                }

                setTimeout(() => {
                    if(!presenceScores[cls].active) {
                         panels[cls].style.display = "none";
                    }
                }, 400); // Wait for transition
            }
        }
    });
}

// Study Timer Logic
let studyTimerInterval = null;
let studySeconds = 0;
const studyTimeDisplay = document.querySelector('.study-time');

function startStudyTimer() {
    if (!studyTimerInterval && studyTimeDisplay) {
        studyTimerInterval = setInterval(() => {
            studySeconds++;
            const m = Math.floor(studySeconds / 60).toString().padStart(2, '0');
            const s = (studySeconds % 60).toString().padStart(2, '0');
            studyTimeDisplay.innerText = `${m}:${s}`;
        }, 1000);
    }
}

function stopStudyTimer() {
    if (studyTimerInterval) {
        clearInterval(studyTimerInterval);
        studyTimerInterval = null;
    }
}

function addToHistory(cls) {
    const now = new Date();
    // Prevent spamming history if same object flips quickly
    const state = presenceScores[cls];
    if (now.getTime() - state.lastAddedToHistory < 5000) return;
    state.lastAddedToHistory = now.getTime();

    const timeStr = now.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute:'2-digit', second:'2-digit' });
    
    const li = document.createElement('li');
    li.innerHTML = `<span>Detected: <strong>${cls}</strong></span> <span class="time">${timeStr}</span>`;
    
    historyList.prepend(li);
    historyRecords.unshift(cls);
    
    if (historyList.children.length > MAX_HISTORY) {
        historyList.removeChild(historyList.lastChild);
        historyRecords.pop();
    }
}

// Event Listeners
togglePauseBtn.addEventListener('click', () => {
    isDetecting = !isDetecting;
    togglePauseBtn.innerText = isDetecting ? "Pause Detection" : "Resume Detection";
    togglePauseBtn.classList.toggle("pulse-glow", isDetecting);
});

toggleBoxesBtn.addEventListener('click', () => {
    showBoxes = !showBoxes;
    toggleBoxesBtn.innerText = showBoxes ? "Hide BBoxes" : "Show BBoxes";
    if (!showBoxes) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
});

// Particles Animation Effect on Load
function setupParticles() {
    const bg = document.getElementById('particles-bg');
    for (let i = 0; i < 20; i++) {
        const particle = document.createElement('div');
        particle.className = 'particle';
        const size = Math.random() * 8 + 2;
        particle.style.width = size + 'px';
        particle.style.height = size + 'px';
        particle.style.left = Math.random() * 100 + 'vw';
        particle.style.animationDelay = (Math.random() * 20) + 's';
        particle.style.animationDuration = (10 + Math.random() * 20) + 's';
        bg.appendChild(particle);
    }
}

setupParticles();
init();
