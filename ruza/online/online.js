/* Публичная копия монтажной панели — поведение.
   Своё состояние она берёт из state.json (landing.js), а здесь:
   · полоса «сегодня + семь архивов»;
   · снятие всего, что на живой панели нажимается.
   Скрипт не перерисовывает панель заново: он только убирает управление,
   чтобы разметка осталась ровно той же, что у живого агента. */
(function () {
  "use strict";

  var meta = window.ONLINE_META || {};
  /* Сегодняшняя панель принимает ответ владельца со стоп-линий: галочки
     «ДА/НЕТ», примечание и микрофон уходят в answer.php. Архив — только
     чтение: его состояние уже стало историей, менять там нечего. */
  var liveAnswers = meta.slot === "online" || !meta.slot;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }

  function ruDate(iso) {
    if (!iso) return "—";
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!m) return iso;
    return m[3] + "." + m[2] + "." + m[1];
  }

  /* Надпись на полосе дней — возраст панели, а не дата:
     «вчера», «2 дня назад», «3 дня назад» … «7 дней назад».
     Дата остаётся в подсказке (title), чтобы день можно было проверить. */
  function dayLabel(n) {
    if (n === 1) return "вчера";
    var tail = n >= 2 && n <= 4 ? " дня назад" : " дней назад";
    return n + tail;
  }

  function renderNav() {
    var nav = document.getElementById("onlineNav");
    if (!nav) return;
    /* Полосу дней пишет сервер — в шапке страницы (publish_online.py,
       day_strip_html). Здесь она только дополняется, если пришла пустой:
       раньше она рождалась именно тут, внутри пустого <nav>, и без скрипта
       пропадала вместе с ним (владелец 27.10.2026). */
    if (nav.firstChild) return;
    nav.textContent = "";
    nav.appendChild(el("span", "daystrip-label", "Панели за последние 7 дней:"));
    var now = el("a", "day-chip current", "сегодня");
    now.href = "../online/";
    now.title = "панель текущего дня";
    nav.appendChild(now);
    (meta.archives || []).forEach(function (a, i) {
      var has = a.has !== false;
      var chip = el("a", "day-chip" + (has ? "" : " empty"), dayLabel(i + 1));
      chip.href = "../" + a.slot + "/";
      chip.title = has
        ? "панель за " + ruDate(a.date)
        : "за этот день панель не сохранялась";
      nav.appendChild(chip);
    });
  }

  function renderSlot() {
    var slot = document.getElementById("onlineSlot");
    if (!slot) return;
    if (meta.slot === "online" || !meta.slot) {
      slot.textContent = "сегодня · " + ruDate(meta.today);
    } else {
      slot.textContent = (meta.date ? ruDate(meta.date) : "архив") + " · архив";
    }
  }

  /* Правки владельца и заметки — данные, а не поле ввода.
     В АРХИВЕ пустое окошко убирается (это было бы приглашение печатать в
     никуда), непустое становится карточкой, кнопки снимаются: история уже
     случилась.

     На СЕГОДНЯШНЕЙ странице ничего не снимается. Владелец 21.10.2026:
     «после перехода по ссылке я могу управлять всеми функциями через браузер
     удалённо… так же полноценно, как с рабочей машины». Переключатель режима,
     галочка «делать шаг автоматически», окошко примечания, кнопка «Сохранить
     правку» и текст озвучки на сегодняшней копии — рабочие: их ответ уходит
     в answer.php и доезжает до машины владельца. Поэтому вся эта функция —
     только про архив. */
  function readonly() {
    if (liveAnswers) return;

    var mb = document.getElementById("modeBox");
    if (mb) mb.remove();

    Array.prototype.forEach.call(
      document.querySelectorAll(".block-opts"),
      function (box) {
        if (box.dataset.onlineDone) return;
        box.dataset.onlineDone = "1";
        var ta = box.querySelector("textarea");
        var text = ta ? ta.value.trim() : "";
        if (text) {
          var card = el("div", "card online-note");
          card.appendChild(el("div", "k", "правка владельца"));
          card.appendChild(el("div", "v", text));
          box.parentNode.replaceChild(card, box);
        } else {
          box.remove();
        }
      }
    );

    Array.prototype.forEach.call(
      document.querySelectorAll("textarea.edit"),
      function (ta) {
        ta.readOnly = true;
        ta.setAttribute("aria-readonly", "true");
        ta.setAttribute("tabindex", "-1");
        var row = ta.parentNode && ta.parentNode.querySelector(".row");
        if (row) row.remove();
      }
    );

    Array.prototype.forEach.call(
      document.querySelectorAll("#pipeline .row"),
      function (row) {
        if (!row.querySelector(".btn-ok,.btn-no,.btn-fix")) return;
        row.remove();
      }
    );
    Array.prototype.forEach.call(
      document.querySelectorAll(".stopline .row"),
      function (row) { row.remove(); }
    );

    Array.prototype.forEach.call(
      document.querySelectorAll(
        ".stopline .stop-answer,.stopline .stop-note-box," +
        ".stopline .stop-mic,.stopline .stop-voice"),
      function (node) { node.remove(); }
    );
    /* Архив — история: галочки и кнопка публикации там ничего не меняют,
       поэтому не притворяются рабочими. */
    Array.prototype.forEach.call(
      document.querySelectorAll(".pub-go"),
      function (node) { node.remove(); }
    );
    Array.prototype.forEach.call(
      document.querySelectorAll(".pub-ch input"),
      function (node) { node.disabled = true; }
    );
  }

  function start() {
    document.body.classList.add("online");
    if (!liveAnswers) document.body.classList.add("archive");
    renderNav();
    renderSlot();
    readonly();
    var host = document.getElementById("pipeline");
    if (host && window.MutationObserver) {
      new MutationObserver(readonly).observe(host, { childList: true, subtree: true });
    }
    setTimeout(readonly, 300);
    setTimeout(readonly, 1500);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
