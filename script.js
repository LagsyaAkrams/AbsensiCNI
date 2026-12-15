const GAS_URL = 'https://script.google.com/macros/s/AKfycbxmznrZOeRjpALOfJKz9-7iGs_9T2J1-e93et2ZDbpLPcRxOGS0zbJ0gevRFOb3MC2S/exec';

let personnelList = [];
let currentLogs = [];
let activeSchedule = null;

const SHIFT_INFO = {
  'P': { label: 'Shift Pagi (06:00 - 15:00)', code: 'P' },
  'S': { label: 'Shift Siang (14:00 - 23:00)', code: 'S' },
  'M': { label: 'Shift Malam (22:00 - 07:00)', code: 'M' },
  'L': { label: 'Libur (L)', code: 'L' },
  'NON_SHIFT': { label: 'Non-Shift / Tidak Terjadwal', code: 'NON_SHIFT' }
};

// 1. Live Clock
setInterval(() => {
  const clockEl = document.getElementById('liveClock');
  if (!clockEl) return;
  const now = new Date();
  clockEl.textContent = now.toLocaleString('id-ID', {
    weekday: 'long', day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  }) + ' WIB';
}, 1000);

// 2. Init Kamera & Data Jadwal
window.addEventListener('DOMContentLoaded', async () => {
  const now = new Date();
  const bulanInput = document.getElementById('rekapBulan');
  if (bulanInput) {
    bulanInput.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }

  // Jalankan kamera & ambil jadwal secara paralel agar cepat dan tidak saling blokir
  initCamera();
  await loadPersonnelData();
});

async function initCamera() {
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Browser tidak mendukung akses kamera atau halaman belum HTTPS.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    });
    const video = document.getElementById('video');
    if (video) video.srcObject = stream;
  } catch (err) {
    console.error('Camera error:', err);
    alert('Gagal mengakses kamera: ' + err.message);
  }
}

async function loadPersonnelData() {
  const selAbsen = document.getElementById('selectNama');
  const selRekap = document.getElementById('rekapNama');

  try {
    const res = await fetch(`${GAS_URL}?action=init`, {
      method: 'GET',
      redirect: 'follow'
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch (parseErr) {
      throw new Error('Respon server bukan JSON valid (cek izin akses Web App "Anyone").');
    }

    if (data.status === 'success' && Array.isArray(data.personnel)) {
      personnelList = data.personnel;
      populateDropdowns();
    } else {
      throw new Error(data.message || 'Data personil kosong.');
    }
  } catch (err) {
    console.error('Fetch init error:', err);
    const errMsg = `-- Gagal memuat: ${err.message} --`;
    if (selAbsen) selAbsen.innerHTML = `<option value="">${errMsg}</option>`;
    if (selRekap) selRekap.innerHTML = `<option value="">${errMsg}</option>`;
  }
}

function populateDropdowns() {
  const selAbsen = document.getElementById('selectNama');
  const selRekap = document.getElementById('rekapNama');
  if (!selAbsen || !selRekap) return;

  selAbsen.innerHTML = '<option value="">-- Pilih Nama Kamu --</option>';
  selRekap.innerHTML = '<option value="">-- Pilih Nama --</option>';

  personnelList.forEach(p => {
    const label = p.posisi ? `${p.nama} (${p.posisi})` : p.nama;
    selAbsen.add(new Option(label, p.nama));
    selRekap.add(new Option(label, p.nama));
  });
}

// 3. Logika Pemilihan Personil & Deteksi Shift Malam Lintas Hari
function onSelectPersonil() {
  const nama = document.getElementById('selectNama').value;
  const box = document.getElementById('scheduleBox');
  const btn = document.getElementById('btnSubmit');
  const notif = document.getElementById('notifResult');
  notif.classList.add('hidden');

  if (!nama) {
    box.classList.add('hidden');
    btn.disabled = true;
    activeSchedule = null;
    return;
  }

  const person = personnelList.find(p => p.nama === nama);
  if (!person) return;

  const now = new Date();
  const hour = now.getHours();

  let targetShift = person.today || 'NON_SHIFT';
  let workDate = new Date(now);
  let defaultTipe = 'MASUK';

  // Jika jam 00:00 - 09:59 pagi DAN jadwal kemarin adalah Malam (M), arahkan ke Absen PULANG shift malam kemarin
  if (hour < 10 && person.yesterday === 'M') {
    targetShift = 'M';
    workDate.setDate(now.getDate() - 1);
    defaultTipe = 'PULANG';
  }

  const yyyy = workDate.getFullYear();
  const mm = String(workDate.getMonth() + 1).padStart(2, '0');
  const dd = String(workDate.getDate()).padStart(2, '0');
  const workDateStr = `${yyyy}-${mm}-${dd}`;

  activeSchedule = {
    nama: person.nama,
    posisi: person.posisi || '-',
    shiftCode: targetShift,
    workDateStr: workDateStr
  };

  const info = SHIFT_INFO[targetShift] || SHIFT_INFO['NON_SHIFT'];
  document.getElementById('badgePosisi').textContent = activeSchedule.posisi;
  document.getElementById('badgeShift').textContent = info.label;
  document.getElementById('scheduleDetail').textContent = `Tanggal Kerja Tercatat: ${workDateStr}`;
  document.getElementById('selectTipe').value = defaultTipe;

  box.classList.remove('hidden');

  if (targetShift === 'L' || targetShift === 'NON_SHIFT') {
    btn.disabled = true;
    btn.textContent = targetShift === 'L' ? 'Hari Ini Jadwal Libur (L)' : 'Bukan Jadwal P / S / M';
  } else {
    btn.disabled = false;
    btn.textContent = '📸 Ambil Foto & Kirim Absen';
  }
}

// 4. Capture Foto + Watermark + Kirim ke Apps Script
async function captureAndSubmit() {
  if (!activeSchedule) return;

  const btn = document.getElementById('btnSubmit');
  const video = document.getElementById('video');
  const canvas = document.getElementById('canvas');
  const tipe = document.getElementById('selectTipe').value;

  if (!video || !video.srcObject || video.videoWidth === 0) {
    alert('Kamera belum siap atau terblokir. Pastikan izin kamera aktif lalu muat ulang halaman.');
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Mengunggah foto & mencatat absen...';

  try {
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');

    // Un-mirror hasil foto agar teks/wajah normal
    ctx.save();
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    ctx.restore();

    // Watermark di bagian bawah foto
    const nowStr = new Date().toLocaleString('id-ID');
    const barHeight = Math.max(65, Math.round(canvas.height * 0.13));
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.fillRect(0, canvas.height - barHeight, canvas.width, barHeight);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(
      `${activeSchedule.nama} (${activeSchedule.posisi}) - ${tipe} [Shift ${activeSchedule.shiftCode}]`,
      14,
      canvas.height - barHeight + 26
    );
    ctx.font = '14px sans-serif';
    ctx.fillText(
      `Waktu: ${nowStr} | Tgl Kerja: ${activeSchedule.workDateStr}`,
      14,
      canvas.height - barHeight + 49
    );

    const imageBase64 = canvas.toDataURL('image/jpeg', 0.7);

    // Gunakan text/plain agar terhindar dari CORS preflight OPTIONS block di Google Apps Script
    const res = await fetch(GAS_URL, {
      method: 'POST',
      redirect: 'follow',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify({
        ...activeSchedule,
        tipe: tipe,
        imageBase64: imageBase64
      })
    });

    const text = await res.text();
    const result = JSON.parse(text);

    if (result.status === 'success') {
      const notif = document.getElementById('notifResult');
      const isLate = result.statusTelat === 'TERLAMBAT';
      notif.className = isLate ? 'notif-box late' : 'notif-box';
      notif.classList.remove('hidden');

      const telatMsg = tipe === 'MASUK'
        ? (isLate ? `⚠️ Status: <b>TERLAMBAT ${result.menitTelat} menit</b>` : `✅ Status: <b>TEPAT WAKTU</b>`)
        : `✅ Absen Pulang tercatat.`;

      notif.innerHTML = `
        <div><strong>Absensi ${tipe} Berhasil!</strong></div>
        <div>${telatMsg}</div>
        <hr style="border-color: rgba(255,255,255,0.2); margin: 8px 0;">
        <div>📅 <strong>Info Jadwal Besok:</strong> ${result.nextShift}</div>
      `;
    } else {
      alert('Gagal menyimpan absen: ' + (result.message || 'Error tidak diketahui'));
    }
  } catch (err) {
    console.error('Submit error:', err);
    alert('Gagal mengirim data absensi: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '📸 Ambil Foto & Kirim Absen';
  }
}

// 5. Tab & Rekapitulasi Log per Personil
function switchTab(tab, btnEl) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  if (btnEl) btnEl.classList.add('active');
  document.getElementById('tab-absen').classList.toggle('hidden', tab !== 'absen');
  document.getElementById('tab-rekap').classList.toggle('hidden', tab !== 'rekap');
}

async function loadPersonalLogs() {
  const nama = document.getElementById('rekapNama').value;
  const bulan = document.getElementById('rekapBulan').value;
  if (!nama) return alert('Pilih nama personil terlebih dahulu.');

  const tbody = document.querySelector('#logTable tbody');
  const btnCsv = document.getElementById('btnDownloadCsv');
  tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;">Memuat data...</td></tr>';
  btnCsv.disabled = true;

  try {
    const res = await fetch(`${GAS_URL}?action=logs&nama=${encodeURIComponent(nama)}&bulan=${encodeURIComponent(bulan)}`, {
      method: 'GET',
      redirect: 'follow'
    });
    const text = await res.text();
    const data = JSON.parse(text);

    if (data.status !== 'success') {
      throw new Error(data.message || 'Gagal mengambil log');
    }

    currentLogs = data.logs || [];

    if (currentLogs.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;">Belum ada data absensi di bulan ini.</td></tr>';
      return;
    }

    tbody.innerHTML = currentLogs.map(row => {
      const jamOnly = String(row.timestamp).includes(' ') ? String(row.timestamp).split(' ')[1] : row.timestamp;
      const statusText = `${row.statusTelat}${Number(row.menitTelat) > 0 ? ` (${row.menitTelat}m)` : ''}`;
      return `
        <tr>
          <td>${row.tanggalKerja}</td>
          <td>${row.shift}</td>
          <td>${row.tipe}</td>
          <td>${jamOnly}</td>
          <td>${statusText}</td>
          <td><a href="${row.fotoUrl}" target="_blank" rel="noopener">Lihat</a></td>
        </tr>
      `;
    }).join('');

    btnCsv.disabled = false;
  } catch (err) {
    console.error('Load logs error:', err);
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:#ef4444;">Error: ${err.message}</td></tr>`;
  }
}

function downloadCSV() {
  const nama = document.getElementById('rekapNama').value;
  const bulan = document.getElementById('rekapBulan').value;
  if (!currentLogs.length) return;

  let csv = 'Timestamp,Tanggal Kerja,Nama,Shift,Jam Jadwal,Tipe,Status,Menit Telat,Link Foto\n';
  currentLogs.forEach(r => {
    csv += `"${r.timestamp}","${r.tanggalKerja}","${nama}","${r.shift}","${r.jamJadwal}","${r.tipe}","${r.statusTelat}","${r.menitTelat}","${r.fotoUrl}"\n`;
  });

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `Rekap_Absensi_${nama.replace(/\s+/g, '_')}_${bulan}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
