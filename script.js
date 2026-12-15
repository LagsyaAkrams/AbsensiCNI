const GAS_URL = 'https://script.google.com/macros/s/AKfycbxSFAn7VON1kR3XonS1_4yqErPUJ6Z3K6sZuzJUR0pDK94RHCs6tAWSu3eliR5tzoI/exec';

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
  const now = new Date();
  document.getElementById('liveClock').textContent = now.toLocaleString('id-ID', {
    weekday: 'long', day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  }) + ' WIB';
}, 1000);

// 2. Init Kamera & Data Jadwal
window.addEventListener('DOMContentLoaded', async () => {
  const now = new Date();
  document.getElementById('rekapBulan').value = now.toISOString().slice(0, 7);

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
    document.getElementById('video').srcObject = stream;
  } catch (err) {
    alert('Gagal mengakses kamera. Pastikan izin kamera aktif dan dibuka via HTTPS.');
  }

  try {
    const res = await fetch(`${GAS_URL}?action=init`);
    const data = await res.json();
    if (data.status === 'success') {
      personnelList = data.personnel;
      populateDropdowns();
    }
  } catch (err) {
    alert('Gagal terhubung ke server jadwal.');
  }
});

function populateDropdowns() {
  const selAbsen = document.getElementById('selectNama');
  const selRekap = document.getElementById('rekapNama');
  selAbsen.innerHTML = '<option value="">-- Pilih Nama Kamu --</option>';
  selRekap.innerHTML = '<option value="">-- Pilih Nama --</option>';

  personnelList.forEach(p => {
    const opt1 = new Option(`${p.nama} (${p.posisi})`, p.nama);
    const opt2 = new Option(`${p.nama} (${p.posisi})`, p.nama);
    selAbsen.add(opt1);
    selRekap.add(opt2);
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
    return;
  }

  const person = personnelList.find(p => p.nama === nama);
  const now = new Date();
  const hour = now.getHours();

  let targetShift = person.today;
  let workDate = new Date(now);
  let defaultTipe = 'MASUK';

  if (hour < 10 && person.yesterday === 'M') {
    targetShift = 'M';
    workDate.setDate(now.getDate() - 1);
    defaultTipe = 'PULANG';
  }

  const workDateStr = workDate.toLocaleDateString('en-CA');
  activeSchedule = {
    nama: person.nama,
    posisi: person.posisi,
    shiftCode: targetShift,
    workDateStr: workDateStr
  };

  document.getElementById('badgePosisi').textContent = person.posisi;
  document.getElementById('badgeShift').textContent = SHIFT_INFO[targetShift].label;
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

  btn.disabled = true;
  btn.textContent = 'Mengunggah foto & mencatat absen...';

  canvas.width = video.videoWidth || 640;
  canvas.height = video.videoHeight || 480;
  const ctx = canvas.getContext('2d');
  ctx.translate(canvas.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  const nowStr = new Date().toLocaleString('id-ID');
  ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
  ctx.fillRect(0, canvas.height - 65, canvas.width, 65);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 16px sans-serif';
  ctx.fillText(`${activeSchedule.nama} (${activeSchedule.posisi}) - ${tipe} [Shift ${activeSchedule.shiftCode}]`, 14, canvas.height - 38);
  ctx.font = '14px sans-serif';
  ctx.fillText(`Waktu: ${nowStr} | Tgl Kerja: ${activeSchedule.workDateStr}`, 14, canvas.height - 15);

  const imageBase64 = canvas.toDataURL('image/jpeg', 0.7);

  try {
    const res = await fetch(GAS_URL, {
      method: 'POST',
      body: JSON.stringify({
        ...activeSchedule,
        tipe: tipe,
        imageBase64: imageBase64
      })
    });
    const result = await res.json();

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
      alert('Gagal menyimpan: ' + result.message);
    }
  } catch (err) {
    alert('Terjadi kesalahan jaringan saat mengirim absen.');
  } finally {
    btn.disabled = false;
    btn.textContent = '📸 Ambil Foto & Kirim Absen';
  }
}

// 5. Tab & Rekapitulasi Log per Personil
function switchTab(tab, btnEl) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  btnEl.classList.add('active');
  document.getElementById('tab-absen').classList.toggle('hidden', tab !== 'absen');
  document.getElementById('tab-rekap').classList.toggle('hidden', tab !== 'rekap');
}

async function loadPersonalLogs() {
  const nama = document.getElementById('rekapNama').value;
  const bulan = document.getElementById('rekapBulan').value;
  if (!nama) return alert('Pilih nama personil terlebih dahulu.');

  const tbody = document.querySelector('#logTable tbody');
  tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;">Memuat data...</td></tr>';

  const res = await fetch(`${GAS_URL}?action=logs&nama=${encodeURIComponent(nama)}&bulan=${bulan}`);
  const data = await res.json();
  currentLogs = data.logs || [];

  if (currentLogs.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;">Belum ada data absensi di bulan ini.</td></tr>';
    document.getElementById('btnDownloadCsv').disabled = true;
    return;
  }

  tbody.innerHTML = currentLogs.map(row => `
    <tr>
      <td>${row.tanggalKerja}</td>
      <td>${row.shift}</td>
      <td>${row.tipe}</td>
      <td>${row.timestamp.split(' ')[1] || row.timestamp}</td>
      <td>${row.statusTelat}${row.menitTelat > 0 ? ` (${row.menitTelat}m)` : ''}</td>
      <td><a href="${row.fotoUrl}" target="_blank">Lihat</a></td>
    </tr>
  `).join('');

  document.getElementById('btnDownloadCsv').disabled = false;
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
  link.click();
}
