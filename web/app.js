const drop = document.getElementById("drop");
const fileInput = document.getElementById("file");
const bar = document.querySelector(".bar");
const fill = document.getElementById("fill");
const status = document.getElementById("status");
const meta = document.getElementById("meta");
const player = document.getElementById("player");

drop.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  if (fileInput.files.length) start(fileInput.files[0]);
});

["dragenter", "dragover"].forEach((evt) =>
  drop.addEventListener(evt, (e) => {
    e.preventDefault();
    drop.classList.add("hover");
  })
);
["dragleave", "drop"].forEach((evt) =>
  drop.addEventListener(evt, (e) => {
    e.preventDefault();
    drop.classList.remove("hover");
  })
);
drop.addEventListener("drop", (e) => {
  const file = e.dataTransfer.files[0];
  if (file) start(file);
});

async function start(file) {
  meta.style.display = "none";
  player.style.display = "none";
  bar.style.display = "block";
  // Indeterminate-ish feedback: the server transcodes synchronously, so we creep the bar.
  let pct = 4;
  fill.style.width = pct + "%";
  status.textContent = `Transcoding ${file.name} …`;
  const creep = setInterval(() => {
    pct = Math.min(92, pct + 2);
    fill.style.width = pct + "%";
  }, 700);

  const body = new FormData();
  body.append("video", file);

  try {
    const res = await fetch("/api/transcode", { method: "POST", body });
    const data = await res.json();
    clearInterval(creep);
    if (!res.ok) throw new Error(data.error || "Transcode failed");
    fill.style.width = "100%";
    status.textContent = "Ready.";
    showResult(data);
  } catch (err) {
    clearInterval(creep);
    fill.style.width = "0";
    status.textContent = "✗ " + err.message;
  }
}

function showResult(data) {
  meta.innerHTML = "";
  for (const r of data.renditions) {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.textContent = `${r.height}p`;
    meta.appendChild(chip);
  }
  if (data.mp4) {
    const a = document.createElement("a");
    a.className = "chip dl";
    a.href = data.mp4;
    a.download = "";
    a.textContent = "↓ download mp4";
    meta.appendChild(a);
  }
  meta.style.display = "flex";

  player.style.display = "block";
  if (player.canPlayType("application/vnd.apple.mpegurl")) {
    player.src = data.master; // Safari has native HLS
  } else if (window.Hls && Hls.isSupported()) {
    const hls = new Hls();
    hls.loadSource(data.master);
    hls.attachMedia(player);
  } else {
    status.textContent = "HLS not supported in this browser; use the MP4 download.";
  }
}
