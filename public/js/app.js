/* Titik masuk aplikasi: memuat semua modul dengan urutan yang sama seperti <script> lama
   (setiap modul hanya mengimpor dari modul sebelumnya, jadi urutan evaluasi tetap). */
import './core.js';
import './crypto.js';
import './ops.js';
import './domain.js';
import './sync.js';
import './auth.js';
import './gcal.js';
import './ui.js';
import './render.js';
import './folders.js';
import './tasks.js';
import './links.js';
import './subtasks.js';
import './forms.js';
import './picker.js';
import './ws.js';
import './ws-ui.js';
import './recur.js';
import './main.js';
