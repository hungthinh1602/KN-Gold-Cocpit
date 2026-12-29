/**
 * Trang /auth (HTML tĩnh, không cần React):
 *   - chưa đăng nhập  → nút "Đăng nhập bằng Google" + đăng nhập bằng mật khẩu
 *   - phải đổi mật khẩu tạm → form đổi mật khẩu
 *   - chờ duyệt / bị khóa → màn hình chờ, gửi thông tin TK sàn, link mở TK, liên hệ admin Telegram;
 *     khách ngoài: liên hệ admin hoặc mua gói
 *   - đã duyệt nhưng hết hạn → màn hình "Hết hạn": khách IB / khách ngoài xin gia hạn, khách mua gói gia hạn bằng thanh toán
 *   - đã duyệt, còn hạn → về dashboard
 * Lưu ý: script bên dưới cố ý không dùng template literal (trang nằm trong chuỗi TS).
 */
export const ACCOUNT_PAGE = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>KN Coffee Trading · Tài khoản</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1115;color:#e8e6e1;font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
.card{width:min(440px,94vw);padding:28px;border:1px solid #30343c;border-radius:18px;background:#171a21;box-shadow:0 18px 60px #0006;margin:24px 0}
h1{margin:0 0 4px;color:#e5b53a;font-size:21px}h2{margin:0 0 8px;font-size:18px}.muted{color:#9ca3af;margin:0 0 18px;font-size:14px}
label{display:block;margin:12px 0 5px;color:#c7cbd1;font-size:13px}input,select,textarea{width:100%;padding:11px 12px;border:1px solid #373d47;border-radius:9px;background:#101319;color:#fff;font:inherit}
textarea{min-height:64px;resize:vertical}button,.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:0;border-radius:9px;padding:11px 14px;font:inherit;font-weight:650;cursor:pointer;text-decoration:none}
.primary{width:100%;margin-top:16px;background:#e5b53a;color:#111}.ghost{background:#252a33;color:#e8e6e1}.tg{background:#229ed9;color:#fff}.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.row>*{flex:1}
.msg{min-height:20px;margin:12px 0 0;font-size:13px}.err{color:#ff9b9b}.ok{color:#86efac}.remember{display:flex;align-items:center;gap:8px;margin-top:12px;color:#aaa;font-size:13px}.remember input{width:auto}
.sep{display:flex;align-items:center;gap:10px;margin:18px 0;color:#6b7280;font-size:12px}.sep:before,.sep:after{content:"";flex:1;height:1px;background:#30343c}
#gbtn{display:flex;justify-content:center;min-height:44px}.box{padding:12px 14px;border-radius:10px;background:#101319;border:1px solid #30343c;margin:12px 0;font-size:14px}
.badge{display:inline-block;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:700}.b-pending{background:#4a3b12;color:#f5d27a}.b-locked{background:#5a2020;color:#ffb4b4}.b-expired{background:#3b2a4a;color:#e0c3ff}
.plans{display:grid;gap:8px;margin-top:10px}.plan{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px;border:1px solid #373d47;border-radius:10px;background:#101319}
.plan b{display:block}.plan small{color:#9ca3af}.plan button{background:#e5b53a;color:#111;padding:9px 12px}
.payinfo{text-align:center}.payinfo img{width:220px;max-width:100%;border-radius:10px;background:#fff;margin:8px auto;display:block}.payinfo code{color:#e5b53a;font-size:15px}
.kv{display:grid;grid-template-columns:auto 1fr;gap:4px 10px;text-align:left;font-size:14px}.kv span{color:#9ca3af}
.who{display:flex;align-items:center;gap:10px;margin-bottom:14px}.who img{width:38px;height:38px;border-radius:50%}.who small{display:block;color:#9ca3af}
[hidden]{display:none!important}details summary{cursor:pointer;color:#c7cbd1;font-size:14px;margin-top:6px}
details.pick{border:1px solid #30343c;border-radius:10px;padding:10px 12px;margin-top:10px}details.pick[open]{border-color:#e5b53a}details.pick>summary{margin:0;font-weight:600;color:#e8e6e1}
</style></head><body><main class="card">
<h1>KN Coffee Trading</h1><p class="muted">Buồng Lái Vàng · dành cho khách thuộc hệ thống KN</p>

<section id="v-loading"><p class="muted">Đang tải…</p></section>

<section id="v-login" hidden>
  <div id="gwrap"><div id="gbtn"></div><p class="muted" style="text-align:center;margin:8px 0 0">Đăng nhập / đăng ký bằng Gmail</p></div>
  <div class="sep">hoặc đăng nhập bằng mật khẩu</div>
  <form id="f-login"><label>Email hoặc tên đăng nhập</label><input name="login" autocomplete="username" required>
    <label>Mật khẩu</label><input name="password" type="password" autocomplete="current-password" required>
    <label class="remember"><input name="remember" type="checkbox" checked> Duy trì đăng nhập 30 ngày</label>
    <button class="primary">Đăng nhập</button></form>
  <div id="nopw" class="box" hidden><b>Tài khoản chưa có mật khẩu.</b><br>Bấm "Đăng nhập bằng Google" ở trên nếu email là Gmail, hoặc nhắn admin để được cấp mật khẩu.
    <div class="row"><a class="btn tg tg-link" target="_blank" rel="noopener">✈️ Liên hệ admin Telegram</a></div></div>
  <p id="m-login" class="msg" role="status"></p>
  <div id="reg-wrap" hidden>
    <div class="sep">chưa có tài khoản?</div>
    <details id="reg-d"><summary>Đăng ký tài khoản mới</summary>
      <form id="f-reg"><label>Họ tên</label><input name="full_name" maxlength="80" required autocomplete="name">
        <label>Email</label><input name="email" type="email" required autocomplete="email">
        <label>Số điện thoại / Zalo / Telegram</label><input name="phone" maxlength="60" required autocomplete="tel" placeholder="Để admin liên hệ bạn">
        <label>Mật khẩu (ít nhất 8 ký tự)</label><input name="password" type="password" minlength="8" required autocomplete="new-password">
        <button class="primary">Đăng ký</button></form>
      <p class="muted" style="margin:8px 0 0">Đăng ký xong tài khoản ở trạng thái chờ duyệt: khách đã mở tài khoản sàn qua link KN gửi thông tin sàn, khách ngoài gửi thông tin liên hệ để admin duyệt.</p>
      <p id="m-reg" class="msg" role="status"></p>
    </details>
  </div>
</section>

<section id="v-change" hidden>
  <div class="who"><img class="avatar" alt="" hidden><div><b class="name"></b><small class="email"></small></div></div>
  <h2 id="c-title">Đổi mật khẩu</h2><p id="c-hint" class="muted"></p>
  <form id="f-change"><div id="c-cur"><label>Mật khẩu hiện tại</label><input name="current_password" type="password" autocomplete="current-password"></div>
    <label>Mật khẩu mới (ít nhất 8 ký tự)</label><input name="new_password" type="password" minlength="8" autocomplete="new-password" required>
    <label>Nhập lại mật khẩu mới</label><input name="confirm" type="password" minlength="8" autocomplete="new-password" required>
    <button class="primary">Lưu mật khẩu</button></form>
  <p id="m-change" class="msg" role="status"></p>
  <div class="row"><button class="ghost logout" type="button">Đăng xuất</button></div>
</section>

<section id="v-wait" hidden>
  <div class="who"><img class="avatar" alt="" hidden><div><b class="name"></b><small class="email"></small></div></div>
  <h2 id="w-title"></h2><p><span id="w-badge" class="badge"></span></p>
  <p id="w-text" class="muted"></p>
  <div id="w-claim" class="box" hidden></div>
  <details id="w-form-wrap" class="pick" open><summary>✅ Tôi đã mở tài khoản sàn qua link KN</summary>
    <p class="muted" style="margin:8px 0 0">Để lại số điện thoại và chọn sàn, số tài khoản (nếu nhớ) để admin đối chiếu nhanh hơn.</p>
    <form id="f-claim"><label>Số điện thoại / Zalo / Telegram</label><input name="phone" maxlength="60" required placeholder="Để admin liên hệ bạn">
      <label>Sàn bạn đã mở tài khoản qua link KN</label><select name="broker" id="broker"><option value="">— Chưa rõ / không nhớ —</option></select>
      <label>Số tài khoản / userId <span id="acc-req" class="muted"></span></label><input name="account" maxlength="40" inputmode="numeric">
      <label>Ghi chú (không bắt buộc)</label><textarea name="note" maxlength="300" placeholder="Ví dụ: đăng ký sàn bằng email khác, tên Telegram…"></textarea>
      <button class="primary">Gửi cho admin</button></form>
  </details>
  <p id="m-wait" class="msg" role="status"></p>
  <div class="row"><a id="ib-link" class="btn ghost" target="_blank" rel="noopener" hidden>🏦 Mở tài khoản qua link KN</a><a class="btn tg tg-link" target="_blank" rel="noopener">✈️ Liên hệ admin</a></div>
  <details id="w-outside" class="pick"><summary>Tôi là khách ngoài (chưa mở tài khoản sàn qua link KN)</summary>
    <p id="w-outside-text" class="muted" style="margin:8px 0 0">Gửi thông tin liên hệ, admin sẽ liên hệ và duyệt cho bạn dùng. Duyệt xong trang tự chuyển vào.</p>
    <form id="f-outside"><label>Họ tên</label><input name="full_name" maxlength="80" required>
      <label>Số điện thoại / Zalo / Telegram</label><input name="phone" maxlength="60" required placeholder="Để admin liên hệ bạn">
      <label>Ghi chú (không bắt buộc)</label><textarea name="note" maxlength="300" placeholder="Bạn biết KN qua ai, muốn dùng để làm gì…"></textarea>
      <button class="primary">Gửi cho admin duyệt</button></form>
    <p id="m-outside" class="msg" role="status"></p>
    <div class="row"><button class="ghost" id="w-buy" type="button" hidden>💳 Mua gói</button></div>
  </details>
  <div class="row"><button class="ghost" id="recheck" type="button">↻ Kiểm tra lại</button><button class="ghost logout" type="button">Đăng xuất</button></div>
</section>

<section id="v-expired" hidden>
  <div class="who"><img class="avatar" alt="" hidden><div><b class="name"></b><small class="email"></small></div></div>
  <h2 id="x-title">Tài khoản đã hết hạn</h2><p><span class="badge b-expired" id="x-badge">HẾT HẠN</span></p>
  <p id="x-text" class="muted"></p>
  <div id="x-renew-wrap"><button class="primary" id="x-renew" type="button">🔁 Xin gia hạn</button></div>
  <p id="m-expired" class="msg" role="status"></p>
  <div class="row"><a class="btn tg tg-link" target="_blank" rel="noopener">✈️ Liên hệ admin</a><button class="ghost" id="x-buy" type="button">💳 Mua / gia hạn gói</button></div>
  <div class="row"><button class="ghost logout" type="button">Đăng xuất</button></div>
</section>

<section id="v-buy" hidden>
  <h2>Chọn gói sử dụng</h2><p class="muted">Dùng đầy đủ chức năng Buồng Lái Vàng. Gia hạn sớm được cộng nối tiếp, không mất ngày.</p>
  <div id="plans" class="plans"></div>
  <div id="payinfo" class="box payinfo" hidden></div>
  <p id="m-buy" class="msg" role="status"></p>
  <div class="row"><button class="ghost" id="buy-back" type="button">← Quay lại</button><a class="btn tg tg-link" target="_blank" rel="noopener">✈️ Hỏi admin</a></div>
</section>
</main>
<script>
var $ = function (s) { return document.querySelector(s); };
var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
var CFG = {}, ME = null, poll = null;

function show(id) { ["v-loading", "v-login", "v-change", "v-wait", "v-expired", "v-buy"].forEach(function (v) { $("#" + v).hidden = v !== id; }); }
function say(el, text, ok) { el.textContent = text || ""; el.className = "msg " + (ok ? "ok" : "err"); }
function api(url, body) {
  return fetch(url, { method: body ? "POST" : "GET", headers: body ? { "Content-Type": "application/json" } : {}, credentials: "same-origin", body: body ? JSON.stringify(body) : undefined })
    .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { d.__status = r.status; return d; }); });
}
function fillWho(u) {
  $$(".name").forEach(function (e) { e.textContent = u.full_name || u.username; });
  $$(".email").forEach(function (e) { e.textContent = u.email || u.username; });
  $$(".avatar").forEach(function (e) { if (u.avatar) { e.src = u.avatar; e.hidden = false; } });
}
function setTelegram(url) {
  $$(".tg-link").forEach(function (a) { if (url) { a.href = url; a.hidden = false; } else a.hidden = true; });
}

function route(u) {
  ME = u;
  if (poll) { clearInterval(poll); poll = null; }
  if (!u) { show("v-login"); initGoogle(); return; }
  fillWho(u);
  if (u.status === "active" && !u.must_change_password && u.access_ok) { location.replace("/"); return; }
  if (u.must_change_password) {
    $("#c-title").textContent = "Đặt mật khẩu mới";
    $("#c-hint").textContent = "Bạn đang dùng mật khẩu tạm do admin cấp. Hãy đặt mật khẩu riêng để tiếp tục.";
    $("#c-cur").hidden = true;
    show("v-change"); return;
  }
  if (u.status === "active") { showExpired(u); return; }
  var locked = u.status === "locked";
  $("#w-title").textContent = locked ? "Tài khoản đang bị khóa" : "Đang chờ xác minh";
  var b = $("#w-badge"); b.textContent = locked ? "ĐÃ KHÓA" : "CHỜ DUYỆT"; b.className = "badge " + (locked ? "b-locked" : "b-pending");
  $("#w-text").textContent = locked
    ? (u.lock_reason || "Tài khoản đã bị khóa.") + " Nếu bạn vẫn giao dịch dưới link KN, gửi lại thông tin tài khoản sàn hoặc nhắn admin."
    : "Trang này dành cho khách đã mở tài khoản sàn dưới link của KN. Admin đang kiểm tra email của bạn — thường trong giờ làm việc. Trang sẽ tự chuyển khi được duyệt.";
  var c = $("#w-claim");
  if (u.claim_broker || u.claim_account) { c.hidden = false; c.textContent = "Đã gửi: " + (u.claim_broker || "?") + " · TK " + (u.claim_account || "?"); } else c.hidden = true;
  $("#w-outside").hidden = locked;
  $("#w-buy").hidden = !CFG.payments;
  $("#w-outside-text").textContent = CFG.payments
    ? "Gửi thông tin liên hệ để admin xem xét cho dùng, hoặc mua gói để dùng ngay sau khi chuyển khoản."
    : "Gửi thông tin liên hệ, admin sẽ liên hệ và duyệt cho bạn dùng. Duyệt xong trang tự chuyển vào.";
  if (u.full_name && !$("#f-outside").full_name.value) $("#f-outside").full_name.value = u.full_name;
  if (u.phone) ["#f-claim", "#f-outside"].forEach(function (id) { if (!$(id).phone.value) $(id).phone.value = u.phone; });
  show("v-wait");
  startPoll();
}

function startPoll() {
  if (poll) clearInterval(poll);
  poll = setInterval(function () { api("/api/auth/me").then(function (d) { if (d.ok && d.user.status === "active" && d.user.access_ok) location.replace("/"); }); }, 30000);
}
function vnDate(sec) { return sec ? new Date(sec * 1000).toLocaleDateString("vi-VN") : ""; }
function money(n) { return new Intl.NumberFormat("vi-VN").format(n) + " đ"; }

function showExpired(u) {
  var paid = u.access_kind === "paid" && !!CFG.payments;
  var never = !u.access_until;
  $("#x-title").textContent = never ? "Tài khoản chưa được cấp hạn dùng" : "Tài khoản đã hết hạn";
  $("#x-badge").textContent = never ? "CHƯA CÓ HẠN" : "HẾT HẠN";
  var when = never ? "" : "Hạn dùng kết thúc ngày " + vnDate(u.access_until) + ". ";
  if (paid) $("#x-text").textContent = when + "Gia hạn gói để tiếp tục dùng Buồng Lái Vàng.";
  else if (u.renew_requested_at) $("#x-text").textContent = when + "Bạn đã gửi yêu cầu gia hạn lúc " + new Date(u.renew_requested_at * 1000).toLocaleString("vi-VN") + ". Admin sẽ duyệt sớm, trang tự chuyển khi xong.";
  else $("#x-text").textContent = when + (u.access_kind === "ib" ? "Bạn là khách mở tài khoản sàn qua KN: bấm Xin gia hạn để admin duyệt cho dùng tiếp." : CFG.payments ? "Bấm Xin gia hạn để admin xem xét, hoặc mua gói để dùng ngay." : "Bấm Xin gia hạn để admin duyệt cho dùng tiếp.");
  $("#x-renew-wrap").hidden = paid || !!u.renew_requested_at;
  $("#x-buy").className = paid ? "btn primary" : "ghost";
  $("#x-buy").hidden = !CFG.payments;
  show("v-expired");
  startPoll();
}

$("#x-renew").onclick = function () {
  say($("#m-expired"), "Đang gửi…", true);
  api("/api/auth/renew-request", {}).then(function (d) {
    if (!d.ok) { say($("#m-expired"), d.error || "Không gửi được"); return; }
    if (d.renewed) { location.replace("/"); return; }
    say($("#m-expired"), "Đã gửi yêu cầu gia hạn cho admin.", true); route(d.user);
  });
};

var backTo = "v-wait";
function openBuy(from) {
  backTo = from;
  $("#payinfo").hidden = true; say($("#m-buy"), "");
  var box = $("#plans"); box.textContent = "Đang tải…";
  api("/api/plans").then(function (d) {
    box.textContent = "";
    if (!d.plans || !d.plans.length) { box.textContent = "Hiện chưa mở bán gói. Vui lòng nhắn admin."; return; }
    d.plans.forEach(function (p) {
      var row = document.createElement("div"); row.className = "plan";
      var info = document.createElement("div");
      var b = document.createElement("b"); b.textContent = p.name; info.appendChild(b);
      var sm = document.createElement("small"); sm.textContent = p.days + " ngày · " + money(p.price_vnd); info.appendChild(sm);
      var btn = document.createElement("button"); btn.type = "button"; btn.textContent = "Chọn";
      btn.onclick = function () { buy(p); };
      row.appendChild(info); row.appendChild(btn); box.appendChild(row);
    });
  });
  show("v-buy");
}
function buy(p) {
  say($("#m-buy"), "Đang tạo yêu cầu…", true);
  api("/api/vip/submit", { plan: p.code, method: "vietqr" }).then(function (d) {
    if (!d.ok) { say($("#m-buy"), d.error || "Không tạo được yêu cầu"); return; }
    var pay = d.pay || {}, box = $("#payinfo"); box.textContent = "";
    var h = document.createElement("b"); h.textContent = "Chuyển khoản " + money(d.amount_vnd) + " · " + d.plan; box.appendChild(h);
    if (pay.bank) {
      var img = document.createElement("img"); img.alt = "Mã VietQR";
      img.src = "https://img.vietqr.io/image/" + encodeURIComponent(pay.bank.id) + "-" + encodeURIComponent(pay.bank.account) + "-compact2.png?amount=" + d.amount_vnd
        + "&addInfo=" + encodeURIComponent(d.payment_id) + "&accountName=" + encodeURIComponent(pay.bank.owner || "");
      box.appendChild(img);
      var kv = document.createElement("div"); kv.className = "kv";
      [["Ngân hàng", pay.bank.id], ["Số TK", pay.bank.account], ["Chủ TK", pay.bank.owner || ""], ["Số tiền", money(d.amount_vnd)]].forEach(function (x) {
        var a = document.createElement("span"); a.textContent = x[0]; var v = document.createElement("b"); v.textContent = x[1]; kv.appendChild(a); kv.appendChild(v);
      });
      box.appendChild(kv);
    } else {
      var no = document.createElement("p"); no.className = "muted"; no.textContent = "Nhắn admin qua Telegram để nhận thông tin chuyển khoản."; box.appendChild(no);
    }
    var memo = document.createElement("p"); memo.appendChild(document.createTextNode("Nội dung chuyển khoản (bắt buộc): "));
    var c = document.createElement("code"); c.textContent = d.payment_id; memo.appendChild(c); box.appendChild(memo);
    if (pay.usdt_trc20 || pay.usdt_bep20) {
      var u = document.createElement("p"); u.className = "muted";
      u.textContent = "Hoặc USDT" + (pay.usdt_trc20 ? " TRC20: " + pay.usdt_trc20 : "") + (pay.usdt_bep20 ? " · BEP20: " + pay.usdt_bep20 : "") + " (gửi mã giao dịch cho admin).";
      box.appendChild(u);
    }
    box.hidden = false;
    say($("#m-buy"), "Đã gửi yêu cầu cho admin. Chuyển khoản xong, admin xác nhận là tài khoản tự mở (trang tự chuyển).", true);
    startPoll();
  });
}
$("#w-buy").onclick = function () { openBuy("v-wait"); };
$("#x-buy").onclick = function () { openBuy("v-expired"); };
$("#buy-back").onclick = function () { show(backTo); };

function load() {
  return api("/api/auth/me").then(function (d) { setTelegram(d.admin_telegram_url || CFG.admin_telegram_url); route(d.ok ? d.user : null); });
}

var gReady = false;
function initGoogle() {
  if (gReady || !CFG.google_client_id) { if (!CFG.google_client_id) $("#gwrap").hidden = true; return; }
  gReady = true;
  var s = document.createElement("script");
  s.src = "https://accounts.google.com/gsi/client"; s.async = true;
  s.onload = function () {
    google.accounts.id.initialize({ client_id: CFG.google_client_id, callback: onGoogle, ux_mode: "popup", auto_select: false });
    google.accounts.id.renderButton($("#gbtn"), { theme: "filled_black", size: "large", shape: "pill", text: "continue_with", locale: "vi", width: 300 });
  };
  s.onerror = function () { say($("#m-login"), "Không tải được nút Google. Kiểm tra mạng rồi tải lại trang."); };
  document.head.appendChild(s);
}
function onGoogle(resp) {
  say($("#m-login"), "Đang đăng nhập…", true);
  api("/api/auth/google", { credential: resp.credential, remember: true }).then(function (d) {
    if (!d.ok) { say($("#m-login"), d.error || "Không đăng nhập được"); if (d.admin_telegram_url) setTelegram(d.admin_telegram_url); return; }
    route(d.user);
  });
}

$("#f-login").onsubmit = function (e) {
  e.preventDefault(); $("#nopw").hidden = true;
  var f = new FormData(e.target);
  say($("#m-login"), "Đang đăng nhập…", true);
  api("/api/auth/login", { login: f.get("login"), password: f.get("password"), remember: !!f.get("remember") }).then(function (d) {
    if (!d.ok) {
      if (d.code === "no_password") { $("#nopw").hidden = false; say($("#m-login"), ""); }
      else say($("#m-login"), d.error || "Không đăng nhập được");
      return;
    }
    route(d.user);
  });
};

$("#f-reg").onsubmit = function (e) {
  e.preventDefault();
  var f = new FormData(e.target);
  say($("#m-reg"), "Đang đăng ký…", true);
  api("/api/auth/register", { email: f.get("email"), full_name: f.get("full_name"), phone: f.get("phone"), password: f.get("password") }).then(function (d) {
    if (!d.ok) { say($("#m-reg"), d.error || "Không đăng ký được"); return; }
    return api("/api/auth/login", { login: f.get("email"), password: f.get("password"), remember: true }).then(function (l) {
      if (!l.ok) { say($("#m-reg"), "Đã đăng ký. Hãy đăng nhập ở trên."); $("#reg-d").open = false; return; }
      route(l.user);
    });
  });
};
$("#f-change").onsubmit = function (e) {
  e.preventDefault();
  var f = new FormData(e.target);
  if (f.get("new_password") !== f.get("confirm")) { say($("#m-change"), "Hai lần nhập mật khẩu mới không khớp"); return; }
  api("/api/auth/change-password", { current_password: f.get("current_password") || "", new_password: f.get("new_password") }).then(function (d) {
    if (!d.ok) { say($("#m-change"), d.error || "Không đổi được mật khẩu"); return; }
    say($("#m-change"), d.message, true); setTimeout(load, 800);
  });
};

$("#f-outside").onsubmit = function (e) {
  e.preventDefault();
  var f = new FormData(e.target);
  say($("#m-outside"), "Đang gửi…", true);
  api("/api/auth/claim", { outside: true, full_name: f.get("full_name"), phone: f.get("phone"), note: f.get("note") }).then(function (d) {
    if (!d.ok) { say($("#m-outside"), d.error || "Không gửi được"); return; }
    if (d.user.status === "active" && d.user.access_ok) { location.replace("/"); return; }
    say($("#m-outside"), "Đã gửi cho admin. Admin sẽ liên hệ và duyệt sớm — trang tự chuyển khi xong.", true); route(d.user);
  });
};
["#w-form-wrap", "#w-outside"].forEach(function (id, i, all) {
  $(id).addEventListener("toggle", function () { if (this.open) $(all[1 - i]).open = false; });
});
$("#broker").onchange = function () {
  var need = this.value === "VT Markets" || this.value === "HFM";
  $("#acc-req").textContent = need ? "(bắt buộc với sàn này)" : "(nếu có)";
  $("#f-claim").account.required = need;
};
$("#f-claim").onsubmit = function (e) {
  e.preventDefault();
  var f = new FormData(e.target);
  say($("#m-wait"), "Đang gửi…", true);
  api("/api/auth/claim", { phone: f.get("phone"), broker: f.get("broker"), account: f.get("account"), note: f.get("note") }).then(function (d) {
    if (!d.ok) { say($("#m-wait"), d.error || "Không gửi được"); return; }
    if (d.user.status === "active" && d.user.access_ok) { location.replace("/"); return; }
    say($("#m-wait"), "Đã gửi cho admin. Bạn sẽ được duyệt sớm.", true); route(d.user); $("#w-form-wrap").open = false;
  });
};
$("#recheck").onclick = function () { say($("#m-wait"), "Đang kiểm tra…", true); load().then(function () { if (ME && ME.status !== "active") say($("#m-wait"), "Chưa được duyệt — vui lòng đợi thêm hoặc nhắn admin.", false); }); };
$$(".logout").forEach(function (b) { b.onclick = function () { api("/api/auth/logout", {}).then(function () { location.replace("/auth"); }); }; });

api("/api/auth/config").then(function (cfg) {
  CFG = cfg || {};
  (CFG.brokers || []).forEach(function (b) { var o = document.createElement("option"); o.value = b; o.textContent = b; $("#broker").appendChild(o); });
  if (CFG.ib_register_url) { $("#ib-link").href = CFG.ib_register_url; $("#ib-link").hidden = false; }
  setTelegram(CFG.admin_telegram_url);
  $("#reg-wrap").hidden = !CFG.allow_register;
  if (!CFG.db) { show("v-login"); $("#gwrap").hidden = true; say($("#m-login"), "Chưa cấu hình cơ sở dữ liệu (D1) — chỉ dùng được mật khẩu chung."); return; }
  load();
});
</script></body></html>`;
