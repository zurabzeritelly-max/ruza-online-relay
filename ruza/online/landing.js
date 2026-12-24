/* Руза · лендинг выпуска — логика
   Источник состояния: window.RUZA_STATE (вшит генератором) +
   живой опрос управляющего сервера / state.json, если он доступен.
   Без innerHTML: только DOM-методы и textContent. */
(function () {
  "use strict";

  var CONTROL = window.RUZA_CONTROL || "http://127.0.0.1:8765";
  /* Раздел канала, где владелец подтверждает публикацию роликов, ушедших
     на YouTube закрытыми (решение 2026-10-20). */
  var STUDIO_SHORTS = "https://studio.youtube.com/channel/UCPgCQcxBdzZQ5tYLSyRN8UQ/videos/short";
  /* TikTok стран не выбирает: подтверждение — это выбор языка ролика и
     кнопка «Опубликовать» в его Студии. Ссылка ведёт туда, а не в YouTube. */
  var TIKTOK_STUDIO = "https://www.tiktok.com/tiktokstudio/upload";
  var state = window.RUZA_STATE || { blocks: [] };
  var openSet = {};

  /* Номер блока в утверждённой карте (0…13, 11.4, ✓ для одобрения) приходит
     из генератора: панель показывает те же номера, что и карта процесса.
     Одобрения в панели Рузы больше нет (владелец 2026-10-21), но этот же
     шаблон рисует панель Анастасии, где подтверждение владельца осталось
     единственным способом выпустить пост, — поэтому код при нём. */
  function badgeFor(b, i) {
    if (b.badge) return String(b.badge);
    if (b.approval) return "✓";
    return String(i);
  }

  /* Языки выпуска и порядок дорожек — тот же список, что в генераторе
     (landing.py → LANGUAGES). Русский всегда первый: он мастер, с которого
     сняты остальные пять дорожек. */
  var LANGUAGE_LABELS = {
    "ru": "Русский", "en": "English", "de": "Deutsch",
    "fr": "Français", "hi": "हिन्दी", "zh-CN": "中文"
  };
  /* Русские названия для подписи в карточке ролика: владелец читает
     «Расшифровка: немецкий», а не код локали. */
  var LANGUAGE_RU = {
    "ru": "русский", "en": "английский", "de": "немецкий",
    "fr": "французский", "hi": "хинди", "zh-CN": "китайский"
  };
  var LANGUAGE_ALIASES = {
    "русский": "ru", "russian": "ru",
    "английский": "en", "english": "en",
    "немецкий": "de", "deutsch": "de", "german": "de",
    "французский": "fr", "français": "fr", "francais": "fr", "french": "fr",
    "хинди": "hi", "हिन्दी": "hi", "hindi": "hi",
    "китайский": "zh-CN", "中文": "zh-CN", "chinese": "zh-CN"
  };
  /* Язык ролика: сначала явное поле lang, затем код или название языка
     в подписи/имени файла. Нет данных — подписи нет, догадок не пишем. */
  function videoLang(c) {
    if (c.lang && LANGUAGE_RU[c.lang]) return c.lang;
    var text = String(c.label || c.href || c.src || "").toLowerCase();
    if (text.indexOf("zh-cn") >= 0 || text.indexOf("zh_cn") >= 0) return "zh-CN";
    var m = text.match(/(?:^|[^a-z])(ru|en|de|fr|hi)(?:[^a-z]|$)/);
    if (m) return m[1];
    for (var name in LANGUAGE_ALIASES) {
      if (text.indexOf(name) >= 0) return LANGUAGE_ALIASES[name];
    }
    return "";
  }

  /* ---------- утилиты ---------- */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }
  function frag() {
    var f = document.createDocumentFragment();
    for (var i = 0; i < arguments.length; i++) if (arguments[i]) f.appendChild(arguments[i]);
    return f;
  }
  function link(href, text, cls) {
    var a = el("a", cls || "link", text);
    a.href = href; a.target = "_blank"; a.rel = "noopener";
    return a;
  }
  /* «2026-10-20 12:34» → «20.10 12:34»: в карточке сети год лишний, а
     машинная запись манифеста читается как код, а не как дата. */
  function shortMoment(at) {
    var m = String(at || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (!m) return String(at || "");
    return m[3] + "." + m[2] + " " + m[4] + ":" + m[5];
  }
  function fmt(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    if (sec < 60) return sec + " с";
    var m = Math.floor(sec / 60), s = sec % 60;
    if (m < 60) return m + " мин" + (s ? " " + s + " с" : "");
    return Math.floor(m / 60) + " ч " + (m % 60) + " мин";
  }

  /* Длительность дорожки — с сотыми: длина ролика считается по дорожке,
     и десятые решают, сколько кадров речи получит версия. */
  function fmtSeconds(sec) {
    var value = Number(sec) || 0;
    return value.toFixed(2).replace(".", ",") + " с";
  }

  /* ---------- обращение к управляющему серверу ---------- */
  /* Один POST на все кнопки панели. Сервер отвечает тем же, что и /state,
     поэтому страница перерисовывается из ответа, а не из своей догадки. */
  function post(path, payload, onOk, onFail, always) {
    fetch(CONTROL + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(function (r) { return r.json(); })
      .then(function (res) {
        if (res.state) state = res.state;
        if (onOk) onOk(res);
      })
      .catch(function (err) { if (onFail) onFail(err); })
      .then(function () { if (always) always(); });
  }

  /* Публичная копия не может звать loopback владельца. Её ответы уходят в
     приёмник на самом хостинге (`answer.php`), а управляющий сервер
     забирает их оттуда и применяет — тем же путём, что ответы стоп-линий. */
  function postAnswer(payload, onDone) {
    fetch("answer.php?ts=" + Date.now(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(function (r) { return r.json(); })
      .then(function (res) { if (onDone) onDone(res && res.ok === true); })
      .catch(function () { if (onDone) onDone(false); });
  }

  /* Галочка, которую владелец нажал на публичной копии, но которую панель
     ещё не успела забрать. Без этой памяти опрос state.json каждые 4 с
     возвращал бы старое значение, и нажатие выглядело бы потерянным. */
  var pendingSelect = {};
  /* Нажатие «Опубликовать» на публичной копии: команда уже в очереди, но
     сервер её ещё не забрал. Пока языки не сдвинулись с «ожидает», кнопка
     говорит «Задание принято» и не отправляет вторую копию. */
  var pendingPublish = {};
  /* Ответ по шагу, нажатый на публичной копии. state.json обновляется только
     после того, как машина владельца применит ответ и переопубликует копию,
     поэтому без этой памяти каждый опрос возвращал бы старую строку статуса
     и «одобрено»/«отклонено» выглядело бы потерянным. */
  var pendingBlock = {};

  function pendingStatusFor(b) {
    if (!window.RUZA_ONLINE || !b.id) return null;
    var p = pendingBlock[b.id];
    if (!p) return null;
    if (b.status === p.status) { delete pendingBlock[b.id]; return null; }
    return p.status;
  }

  function withStatus(b, status) {
    var copy = {}, k;
    for (k in b) {
      if (Object.prototype.hasOwnProperty.call(b, k)) copy[k] = b[k];
    }
    copy.status = status;
    if (status === "waiting") copy.progress = 92;
    return copy;
  }

  var STATUS_TEXT = {
    queued:  "ожидает",
    ready:   "готово к публикации",
    running: "идёт обработка",
    done:    "выполнено",
    failed:  "ошибка",
    waiting: "ожидание одобрения",
    rejected:"отклонено",
    /* Шаг, который делает агент: владелец сказал «да», команды у панели нет.
       Отдельный статус, чтобы это не читалось ни как «выполнено», ни как
       «ещё ждёт одобрения» (правило владельца 22.10.2026). */
    accepted:"принято · ждёт исполнителя",
    /* Шаг вернулся агенту по кнопке «✎ Исправить». Раньше здесь стоял
       `running` — «идёт обработка» над работой, которой никто не ведёт
       (проба 22.10.2026 по блокам 4–8). */
    fix:     "на исправлении · ждёт агента"
  };
  function statusClass(b) {
    if (b.status === "waiting") return "st-running";
    if (b.status === "accepted") return "st-running";
    if (b.status === "fix") return "st-failed";
    /* Отказ владельца — не поломка сборки, но и не «выполнено»: шаг
       возвращается агенту, и цвет тот же, что у отказа, чтобы это было видно
       с первого взгляда при прокрутке. */
    if (b.status === "rejected") return "st-failed";
    if (b.status === "queued" || !b.status) return "st-queued";
    return "st-" + b.status;
  }

  /* ---------- один блок ---------- */
  function blockEl(b, i) {
    var sec = el("section", "step");
    /* Шаг помечен своим именем: по нему публичная копия отличает живой ответ
       владельца от архивной заметки, а ответ на хостинге находит адресата. */
    if (b.id) sec.dataset.block = b.id;
    var shown = pendingStatusFor(b);
    if (shown) b = withStatus(b, shown);
    /* Свёрнутый блок — не «спрятанный отчёт», а срезанное по высоте тело
       (`max-height:0`) и погрешённый до 45 % вид: элементы управления в нём
       есть, а нажать их нельзя. Поэтому: открываем всё, что не ждёт, и
       помним выбор владельца между перерисовками. До 30.10.2026 `openSet`
       хранил только строки индекса, и каждые четыре секунды (перерисовка по
       новому state.json) блок публикации схлопывался обратно — владелец
       видел, как галочка сетей исчезает под пальцем. */
    var opened = !!(b.status && b.status !== "queued");
    if (Object.prototype.hasOwnProperty.call(openSet, i)) {
      opened = openSet[i] === true;
    }
    if (opened) {
      sec.classList.add("open");
      if (b.status && b.status !== "queued") sec.classList.add(b.status);
    }

    var head = el("div", "step-head");
    var badge = badgeFor(b, i);
    if (badge.length > 2) head.appendChild(el("div", "badge wide", badge));
    else head.appendChild(el("div", "badge", badge));

    var title = el("div", "step-title");
    title.appendChild(el("h3", null, b.title || ("Шаг " + (i + 1))));
    if (b.subtitle) title.appendChild(el("p", null, b.subtitle));
    head.appendChild(title);

    /* Счётчик набора: «5 из 6». Блок, который собирается из списка файлов,
       обязан показывать, сколько их уже есть. Без этого шесть карточек,
       пять из которых пустые, выглядят как «дорожки не отображаются» —
       ровно так это прочитал владелец 22.10.2026. */
    if (b.set && b.set.total) {
      var complete = b.set.have >= b.set.total;
      head.appendChild(el("div", "set-count" + (complete ? " full" : ""),
        b.set.have + " из " + b.set.total));
    }
    head.appendChild(el("div", "step-status " + statusClass(b),
      STATUS_TEXT[b.status] || b.status || "ожидает"));
    head.appendChild(el("div", "chev", "▾"));
    sec.appendChild(head);

    var bar = el("i");
    if (b.status !== "queued") {
      var prog = el("div", "prog");
      prog.appendChild(bar);
      sec.appendChild(prog);
    }

    if (b.status === "running" && b.eta_seconds) {
      var meta = el("div", "prog-meta");
      meta.appendChild(el("span", null, "прогноз: " + fmt(b.eta_seconds)));
      var eta = el("span", "eta", "…");
      eta.dataset.started = String(b.started_at || Date.now());
      eta.dataset.eta = String(b.eta_seconds);
      meta.appendChild(eta);
      sec.appendChild(meta);
    }

    var body = el("div", "step-body");
    var inner = el("div", "step-inner");
    /* Дорожки идут сеткой, а не столбиком: их шесть, и владелец сверяет их
       между собой. Столбиком в кадр влезала одна с половиной карточки, и
       остальные пять выглядели как «не отображаются» (жалоба 22.10.2026).
       Сетка держит все шесть в одном экране, а соседние элементы остаются
       как были — одиночная карточка посреди блока не должна растягиваться
       на всю ширину только потому, что она аудио. */
    var content = b.content || [];
    var audioTotal = 0;
    content.forEach(function (c) { if (c.type === "audio") audioTotal++; });
    /* Согласующие боксы — часть этапа, а не приложение к нему. В наборе из
       дорожек порядок работы такой: владелец слушает русский мастер, отвечает
       «да/нет» по шагу и пишет правку, и только потом переходит к переводам.
       Поэтому при двух и более дорожках боксы встают между мастером и первым
       переводом (правило владельца 29.10.2026). Под всеми шестью они читались
       как «согласование после работы», хотя решает владелец по мастеру. */
    var consentsInsideGrid = audioTotal > 1;
    var consentsPlaced = false;
    function placeConsents(target) {
      /* Блок одобрения рисуется только там, где он есть в данных: у Рузы его
         сняли 21.10.2026, у Анастасии он остаётся стоп-линией. */
      if (b.approval) target.appendChild(approvalEl(b, i));
      target.appendChild(blockOptionsEl(b, i));
      consentsPlaced = true;
    }
    var audioGrid = null;
    var audioSeen = 0;
    content.forEach(function (c) {
      if (c.type === "audio") {
        if (!audioGrid) {
          audioGrid = el("div", "audio-grid");
          inner.appendChild(audioGrid);
        }
        audioGrid.appendChild(contentEl(c));
        audioSeen++;
        if (consentsInsideGrid && audioSeen === 1) placeConsents(audioGrid);
        return;
      }
      audioGrid = null;
      inner.appendChild(contentEl(c));
    });
    if (!consentsPlaced) placeConsents(inner);
    body.appendChild(inner);
    sec.appendChild(body);

    head.addEventListener("click", function () {
      sec.classList.toggle("open");
      openSet[i] = sec.classList.contains("open");
    });

    requestAnimationFrame(function () {
      bar.style.width = (b.status === "done" ? 100 : (b.progress || 0)) + "%";
    });
    return sec;
  }

  /* ---------- содержимое по типу ---------- */
  function contentEl(c) {
    var box, cd, a, img, v;
    switch (c.type) {
      case "quote":
        box = el("div", "quote");
        if (c.lang || c.order) {
          /* Порядок шага стоит на карточке: «1 · русский мастер» идёт первым,
             переводы — «2 · перевод». Владелец 01.11.2026: без этой подписи
             нельзя было понять, где русский текст, а где переводы. */
          var langTag = el("div", "q-lang");
          var parts = [];
          if (c.order) parts.push(c.order);
          if (c.lang) parts.push(LANGUAGE_LABELS[c.lang] || c.lang);
          langTag.textContent = parts.join(" · ");
          box.appendChild(langTag);
        }
        box.appendChild(el("div", "q-text", "«" + c.text + "»"));
        box.appendChild(el("div", "q-author", c.author));
        if (c.source) box.appendChild(el("div", "q-src", c.source));
        if (c.href) {
          var sr = el("div", "q-src");
          sr.appendChild(link(c.href, "открыть файл цитаты ↗"));
          box.appendChild(sr);
        }
        return box;

      case "audio":
        box = el("div", "card");
        box.appendChild(el("div", "k", c.label || ("озвучка · " + (c.lang || "ru"))));
        /* Шаг набора: русский мастер записывается первым, переводы — вторыми.
           Подпись нужна, чтобы «3 из 6» читалось как «мастер и два перевода»,
           а не как шесть равных дорожек. */
        if (c.order) box.appendChild(el("div", "q-src", c.order));
        if (!c.src) {
          /* Дорожки нет — плеера нет вовсе. Раньше здесь всё равно стоял
             <audio controls> без источника: у него записывали `disabled`,
             а такого свойства у медиаэлемента не существует, и владелец
             видел пять исправных на вид плееров, которые молчат на любое
             нажатие. Пустой плеер — обещание, которого нет. */
          box.appendChild(el("div", "v", c.disabled_note || "дорожка ещё не записана"));
          return box;
        }
        a = el("audio");
        a.controls = true;
        a.preload = "metadata";
        a.style.width = "100%";
        a.src = c.src;
        box.appendChild(a);
        if (c.seconds) {
          /* Длина рядом с плеером: у дорожек разных языков она разная, и это
             не ошибка — английская фраза короче русской на треть. Без цифры
             владельцу приходится слушать каждую дорожку до конца, чтобы
             понять, чем одна отличается от другой. */
          box.appendChild(el("div", "v", fmtSeconds(c.seconds)));
        }
        if (c.href) box.appendChild(link(c.href, "файл ↗"));
        return box;

      case "images":
        box = el("div", "grid");
        (c.items || []).forEach(function (im) {
          cd = el("div", "card");
          cd.appendChild(el("div", "k", im.label || "кадр"));
          if (im.src) {
            img = el("img"); img.src = im.src; img.alt = im.label || "";
            img.loading = "lazy";
            cd.appendChild(img);
          }
          if (im.size) cd.appendChild(el("div", "v", im.size));
          box.appendChild(cd);
        });
        return box;

      case "video":
        /* Предпросмотр не рисуется: панель не тянет метаданные и не
           загружает видео у каждого, кто просто открыл страницу. Остаётся
           название ролика и прямая ссылка на файл. */
        box = el("div", "card");
        box.appendChild(el("div", "k", c.label || "ролик"));
        var row = el("div", "row");
        if (c.href || c.src) {
          row.appendChild(link(c.href || c.src, "Открыть ролик", "btn btn-open"));
        } else {
          row.appendChild(el("div", "v", "ролик ещё не загружен"));
        }
        var code = videoLang(c);
        if (code) {
          row.appendChild(el("div", "lang-note",
            "Расшифровка: " + LANGUAGE_RU[code]));
        }
        box.appendChild(row);
        return box;

      case "files":
        box = el("div", "grid");
        (c.items || []).forEach(function (f) {
          cd = el("div", "card");
          cd.appendChild(el("div", "k", f.label || "файл"));
          cd.appendChild(el("div", "v", f.name || ""));
          if (f.href) cd.appendChild(link(f.href, "открыть ↗"));
          box.appendChild(cd);
        });
        return box;

      case "channels":
        box = el("div", "grid");
        (c.items || []).forEach(function (ch) {
          cd = el("div", "card");
          cd.appendChild(el("div", "k", ch.name));
          cd.appendChild(el("div", "v", ch.state || "—"));
          if (ch.href) cd.appendChild(link(ch.href, "смотреть ↗"));
          box.appendChild(cd);
        });
        return box;

      case "publish-grid":
        return publishGridEl(c);

      case "editable":
        box = el("div", "card");
        box.appendChild(el("div", "k", c.label || "текст озвучки · narration.txt"));
        var ta = el("textarea", "edit");
        ta.value = c.value || "";
        ta.dataset.path = c.path || "narration.txt";
        ta.dataset.key = "edit:" + ta.dataset.path;
        ta.dataset.saved = ta.value;
        box.appendChild(ta);
        var row = el("div", "row");
        var save = el("button", "btn btn-fix", "Сохранить правку");
        save.addEventListener("click", function () { saveText(ta, save); });
        row.appendChild(save);
        box.appendChild(row);
        return box;

      case "text":
      default:
        box = el("div", "card");
        if (c.label) box.appendChild(el("div", "k", c.label));
        var body = el("div", "v");
        var raw = c.text || c.value || "";
        /* Документы шага (`scenario.md`, `idea.md`) приходят с диска обычным
           текстом. До 22.10.2026 панель так их и показывала: решётки, палки
           таблиц, звёздочки — владелец читал разметку вместо раскадровки. */
        if (/\.md$/i.test(c.label || "") || /^\s*#{1,4}\s/m.test(raw)) {
          body.className = "v md";
          body.appendChild(mdToNodes(raw));
        } else {
          body.textContent = raw;
        }
        box.appendChild(body);
        return box;
    }
  }

  /* ---------- разбор markdown для документов шага ---------- */
  /* Ровно под то, что лежит в `scenario.md`: заголовки, таблицы, списки,
     цитата, код, жирный. Внешних библиотек не тянем — страница переносимая,
     её встраивают в один файл. Собираем узлы, а не строку HTML: текст файла
     приходит с диска, и он не должен уметь рисовать теги. */
  function mdInline(parent, text) {
    String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g).forEach(function (p) {
      if (!p) return;
      if (p.length > 4 && p.slice(0, 2) === "**" && p.slice(-2) === "**") {
        parent.appendChild(el("b", null, p.slice(2, -2)));
      } else if (p.length > 2 && p.charAt(0) === "`" && p.slice(-1) === "`") {
        parent.appendChild(el("code", null, p.slice(1, -1)));
      } else {
        parent.appendChild(document.createTextNode(p));
      }
    });
    return parent;
  }

  function mdToNodes(src) {
    var lines = String(src || "").split(/\r?\n/);
    var out = document.createDocumentFragment();
    var i = 0, m, lvl, table, tr, list, pre, buf, head, n;
    var cells = function (row) {
      return row.trim().replace(/^\||\|$/g, "").split("|").map(function (c) {
        return c.trim();
      });
    };
    while (i < lines.length) {
      if (/^```/.test(lines[i])) {
        buf = []; i++;
        while (i < lines.length && !/^```/.test(lines[i])) { buf.push(lines[i]); i++; }
        i++;
        pre = el("pre", "md-code", buf.join("\n"));
        out.appendChild(pre);
        continue;
      }
      if (/^\s*\|/.test(lines[i]) && i + 1 < lines.length
          && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
        head = cells(lines[i]); i += 2;
        table = el("table");
        tr = el("tr");
        head.forEach(function (c) { tr.appendChild(mdInline(el("th"), c)); });
        table.appendChild(el("thead")).appendChild(tr);
        var tb = el("tbody");
        while (i < lines.length && /^\s*\|/.test(lines[i])) {
          tr = el("tr");
          cells(lines[i]).forEach(function (c) { tr.appendChild(mdInline(el("td"), c)); });
          tb.appendChild(tr);
          i++;
        }
        table.appendChild(tb);
        out.appendChild(el("div", "md-table")).appendChild(table);
        continue;
      }
      m = lines[i].match(/^(#{1,4})\s+(.*)$/);
      if (m) {
        lvl = Math.min(m[1].length + 2, 6);   // h1 внутри карточки — не h1
        out.appendChild(mdInline(el("h" + lvl, "md-h"), m[2]));
        i++; continue;
      }
      if (/^\s*[-*]\s+/.test(lines[i])) {
        list = el("ul", "md-list");
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          list.appendChild(mdInline(el("li"),
            lines[i].replace(/^\s*[-*]\s+/, "")));
          i++;
        }
        out.appendChild(list);
        continue;
      }
      if (/^>\s?/.test(lines[i])) {
        n = el("blockquote", "md-q");
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          if (n.childNodes.length) n.appendChild(el("br"));
          mdInline(n, lines[i].replace(/^>\s?/, ""));
          i++;
        }
        out.appendChild(n);
        continue;
      }
      if (!lines[i].trim()) { i++; continue; }
      /* Абзац собираем из подряд идущих строк: в файле жирный и код часто
         перенесены на следующую строку, и построчный разбор оставлял в
         карточке звёздочки и обратные кавычки как есть. */
      buf = [lines[i].trim()];
      i++;
      while (i < lines.length && lines[i].trim()
             && !/^(\s*\||#{1,4}\s|[-*]\s|>\s?|```)/.test(lines[i])) {
        buf.push(lines[i].trim());
        i++;
      }
      out.appendChild(mdInline(el("p", "md-p"), buf.join(" ")));
    }
    return out;
  }

  /* ---------- этап 13: шесть языков, пять сетей ---------- */
  /* Боксы стоят в один ряд и не связаны друг с другом: галочки и кнопка
     каждого языка уходят на сервер отдельным запросом. Публичная копия
     показывает ту же сетку, но не публикует — загрузка идёт только с
     основной панели на машине владельца. */
  function pubStateClass(s) {
    if (s === "published") return "st-done";
    /* Загружено, но закрыто: это не «готово» и не «ошибка» — работа
       перешла к владельцу, и цвет должен это показывать. */
    if (s === "review") return "st-running";
    if (s === "scheduled") return "st-running";
    if (s === "publishing") return "st-running";
    if (s === "failed") return "st-failed";
    return "st-queued";
  }

  function publishGridEl(c) {
    var wrap = el("div", "pub-wrap");
    if (c.hint) wrap.appendChild(el("div", "pub-hint", c.hint));

    var row = el("div", "pub-row");
    (c.items || []).forEach(function (item) {
      var boxEl = el("div", "pub-box");

      var head = el("div", "pub-head");
      head.appendChild(el("div", "pub-lang", item.label || item.lang));
      head.appendChild(el("div", "pub-code", item.lang));
      boxEl.appendChild(head);
      boxEl.appendChild(el("div", "pub-file", item.file || ""));

      /* Сводка языка одной строкой: сколько сетей уже держат этот ролик.
         Владелец 2026-10-21: «всё, что опубликовано, должно быть помечено
         как опубликовано» — считать это глазами по пяти строкам значит
         однажды посчитать неверно. */
      var got = [], left = [];
      (item.channels || []).forEach(function (ch) {
        if (!ch.connected) return;
        if (ch.state === "published") got.push(ch.name);
        else left.push(ch.name);
      });
      var total = got.length + left.length;
      var summary = el("div", "pub-summary" + (left.length ? " part" : ""));
      summary.appendChild(el("div", "pub-summary-n",
        "опубликовано " + got.length + " из " + total));
      summary.appendChild(el("div", "pub-summary-s",
        left.length ? "ждёт: " + left.join(", ") : "все сети держат ролик"));
      summary.title = got.length
        ? "на канале: " + got.join(", ")
        : "ролик ещё нигде не опубликован";
      boxEl.appendChild(summary);

      /* Список стран — это YouTube: там он исполняется платформой. У TikTok
         видимость своя и стоит под его галочкой, иначе строка обещала бы
         настройку, которой у TikTok нет. */
      var vis = el("div", "pub-vis",
        "YouTube: " + (item.regions_label || "—"));
      vis.title = item.regions_label || "";
      boxEl.appendChild(vis);

      if (item.title) {
        var title = el("div", "pub-title", item.title);
        title.title = item.title;
        boxEl.appendChild(title);
      }

      /* Карточка ролика, какой её получит YouTube. Пять строк — по одной на
         поле инструкции владельца; описание живёт в подсказке строки
         «описание», потому что в узком боксе оно занимает весь экран. */
      if (item.card) {
        var card = el("div", "pub-card");
        var rows = [
          ["Описание: " + (item.card.description || "—"), item.card.description || ""],
          ["Плейлист: " + (item.card.playlist || "—"), ""],
          ["Аудитория: " + item.card.audience + " · " + item.card.age, ""],
          ["Доступ: " + item.card.privacy + " · значок: " + item.card.thumbnail, ""],
          ["Субтитры: " + item.card.captions, ""]
        ];
        rows.forEach(function (pair) {
          var row = el("div", "pub-card-row", pair[0]);
          /* В узком боксе длинное значение обрезается, поэтому полный текст
             всегда лежит в подсказке — владельцу не нужно ничего открывать. */
          row.title = pair[1] || pair[0];
          card.appendChild(row);
        });
        boxEl.appendChild(card);
      }

      var chs = el("div", "pub-chs");
      var go = null;

      /* Что владелец отметил прямо сейчас. Кнопка считается по галочкам в
         его руках, а не по прошлому ответу state.json: иначе после клика
         она остаётся серой до следующего опроса, и выглядит это как
         «галочка не работает». */
      function byKey(key) {
        var list = item.channels || [];
        for (var i = 0; i < list.length; i++) {
          if (list[i].key === key) return list[i];
        }
        return null;
      }
      function isChecked(ch) {
        var pair = item.lang + ":" + ch.key;
        if (Object.prototype.hasOwnProperty.call(pendingSelect, pair)) {
          return pendingSelect[pair] === true;
        }
        return ch.checked === true;
      }
      function picked() {
        return (item.channels || []).filter(isChecked);
      }
      /* Уже загруженное повторно не грузим: второй ролик на канале — это
         не «ещё раз», это дубль. Подтверждение идёт в Студии. */
      function fresh(list) {
        return list.filter(function (ch) {
          return ch.state !== "review" && ch.state !== "published"
              && ch.state !== "scheduled" && ch.state !== "publishing";
        });
      }
      /* Команда на публикацию уже ушла в очередь, но сервер её ещё не
         забрал: пока отмеченные сети стоят в «ожидает», второй раз не
         отправляем — иначе получилась бы вторая копия. */
      function publishWait() {
        var wait = pendingPublish[item.lang];
        if (!wait) return 0;
        if (Date.now() - wait.at > 10 * 60 * 1000) {
          delete pendingPublish[item.lang];
          return 0;
        }
        var still = wait.channels.filter(function (key) {
          var ch = byKey(key);
          return ch && (ch.state === "pending" || !ch.state);
        });
        if (!still.length) {
          delete pendingPublish[item.lang];
          return 0;
        }
        return still.length;
      }
      function refreshGo() {
        if (!go) return;
        var all = picked(), todo = fresh(all), waiting = publishWait();
        if (item.locked) {
          go.disabled = true;
          go.textContent = "Публикуется…";
          go.title = "";
          return;
        }
        go.textContent = "Опубликовать" + (all.length ? " · " + all.length : "");
        if (!all.length) {
          go.disabled = true;
          go.title = "Отметьте хотя бы одну сеть";
          return;
        }
        if (!todo.length) {
          go.disabled = true;
          go.textContent = "Уже на канале";
          go.title = "Ролик загружен — подтвердите публикацию в YouTube Studio → Shorts";
          return;
        }
        if (waiting) {
          go.disabled = true;
          go.textContent = "Задание принято";
          go.title = "основная панель заберёт команду в течение минуты";
          return;
        }
        go.disabled = false;
        go.title = "Публикация по отмеченным сетям — " + todo.length;
      }

      (item.channels || []).forEach(function (ch) {
        var line = el("label", "pub-ch" + (ch.connected ? "" : " off"));
        var tick = el("input");
        tick.type = "checkbox";
        var pair = item.lang + ":" + ch.key;
        /* Ответ уже принят — показываем его, даже если state.json ещё
           старый. Как только сервер догонит, запись снимается сама. */
        var hasPending = Object.prototype.hasOwnProperty.call(pendingSelect, pair);
        if (hasPending && pendingSelect[pair] === (ch.checked === true)) {
          delete pendingSelect[pair];
          hasPending = false;
        }
        tick.checked = hasPending ? pendingSelect[pair] : ch.checked === true;
        /* Сеть, которая уже держит ролик (или сама откроет его в срок),
           повторно не отмечается: галочка, которую всё равно проигнорируют,
           читается как «щелчок не сработал». Что мешает — сказано в
           подсказке. */
        var frozen = ch.state === "published" || ch.state === "scheduled"
                  || ch.state === "publishing" || ch.state === "review"
                  || !ch.connected;
        if (frozen) {
          tick.disabled = true;
          tick.title = ch.connected
            ? (ch.state === "published" ? "уже опубликовано — второй раз не грузим"
              : ch.state === "scheduled" ? "выйдет само по расписанию"
              : "ролик уже на канале — осталось подтверждение")
            : "сеть не подключена";
        }
        tick.addEventListener("change", function () {
          var want = tick.checked;
          /* Галочка и кнопка меняются сразу, не дожидаясь сервера. */
          pendingSelect[pair] = want;
          refreshGo();
          if (window.RUZA_ONLINE) {
            tick.disabled = true;
            postAnswer({ select: { lang: item.lang, channel: ch.key, checked: want } },
              function (ok) {
                tick.disabled = false;
                if (!ok) {
                  delete pendingSelect[pair];
                  tick.checked = ch.checked === true;
                  refreshGo();
                  toast("Не дошло до панели — нажмите ещё раз");
                  return;
                }
                toast((want ? "Отмечено: " : "Снято: ") + ch.name +
                      " · панель применит в течение минуты");
              });
            return;
          }
          post("/publication",
            { action: "select", lang: item.lang, channel: ch.key,
              checked: want },
            function (res) {
              if (res && res.ok === false) {
                delete pendingSelect[pair];
                tick.checked = ch.checked === true;
                refreshGo();
                toast(res.error || "выбор не сохранён");
                return;
              }
              /* Сервер сохранил выбор и вернул состояние — дальше живём по
                 нему, память о несохранённом больше не нужна. */
              delete pendingSelect[pair];
              rerender();
            },
            function () {
              delete pendingSelect[pair];
              tick.checked = ch.checked === true;
              refreshGo();
              toast("Управляющий сервер недоступен — выбор не сохранён");
            });
        });
        line.appendChild(tick);
        line.appendChild(el("span", "pub-name", ch.name));
        chs.appendChild(line);

        /* Состояние и срок — своей строкой под сетью. В плашке они съедали
           имя сети («Instagr…»), а «опубликовано» без даты не отвечает на
           вопрос «когда вышел». */
        var stateText = ch.state_label || ch.state || "";
        if (ch.at) stateText += " · " + shortMoment(ch.at);
        var state = el("div", "pub-when " + pubStateClass(ch.state), stateText);
        if (ch.at) state.title = ch.name + ": " + stateText;
        chs.appendChild(state);

        /* У TikTok своя строка видимости: «страны TikTok не выбирает,
           язык ролика — выбирает». Под галочкой она читается как свойство
           этой сети, а не как общая настройка выпуска. */
        if (ch.key === "tiktok" && ch.reach) {
          var reach = el("div", "pub-reach", ch.reach);
          reach.title = ch.reach;
          chs.appendChild(reach);
        }

        if (ch.url) {
          var href = el("div", "pub-url");
          href.appendChild(link(ch.url, "открыть публикацию ↗"));
          chs.appendChild(href);
        }
        if (ch.note && ch.state === "failed") {
          chs.appendChild(el("div", "pub-err", ch.note));
        }
        if (ch.state === "scheduled") {
          /* Владелец 2026-10-20: публикация отложена на 00:00, открывает её
             сам YouTube. Подтверждать нечего — здесь только срок из
             примечания и ссылка для проверки. */
          chs.appendChild(el("div", "pub-review", "Отложено — выйдет само в 00:00"));
        }
        if (ch.state === "review") {
          /* Ролик уже на канале, но закрыт. Владелец 2026-10-20 публикует
             его сам в разделе Shorts — поэтому здесь не «опубликовано»,
             а прямая дорога туда. У TikTok это не «закрыт», а «пакет
             собран»: язык ролика и кнопку ставит человек в Студии. */
          if (ch.key === "tiktok") {
            chs.appendChild(el("div", "pub-review",
              "Пакет собран — выставьте язык ролика в TikTok Studio"));
            chs.appendChild(link(TIKTOK_STUDIO, "TikTok Studio → загрузка ↗"));
          } else {
            chs.appendChild(el("div", "pub-review",
              "Закрыт до вашего подтверждения в Студии"));
            chs.appendChild(link(STUDIO_SHORTS, "YouTube Studio → Shorts ↗"));
          }
        }
        if (ch.note && ch.state === "not-connected") {
          chs.appendChild(el("div", "pub-off", ch.note));
        }
      });
      boxEl.appendChild(chs);

      go = el("button", "btn btn-ok pub-go", "Опубликовать");
      go.addEventListener("click", function () {
        if (go.disabled) return;
        var todo = fresh(picked());
        if (!todo.length) {
          toast("Все отмеченные сети уже загружены");
          refreshGo();
          return;
        }
        var keys = todo.map(function (ch) { return ch.key; });
        var names = todo.map(function (ch) { return ch.name; }).join(", ");
        if (window.RUZA_ONLINE) {
          /* Публичная копия не может стучаться в 127.0.0.1, поэтому нажатие
             уходит в очередь answer.php тем же путём, что и галочки. */
          go.disabled = true;
          go.textContent = "Отправляю…";
          postAnswer({ publish: { lang: item.lang, channels: keys } },
            function (ok) {
              if (!ok) {
                refreshGo();
                toast("Не дошло до панели — нажмите ещё раз");
                return;
              }
              pendingPublish[item.lang] = { channels: keys, at: Date.now() };
              refreshGo();
              toast("Опубликую: " + names + " — панель применит в течение минуты");
            });
          return;
        }
        go.disabled = true;
        go.textContent = "Запускаю…";
        post("/publication", { action: "publish", lang: item.lang, channels: keys },
          function (res) {
            if (res && res.ok === false) {
              refreshGo();
              toast(res.error || "публикация не запущена");
              return;
            }
            toast(res.message || "публикация запущена");
            rerender();
          },
          function () {
            refreshGo();
            toast("Управляющий сервер недоступен — публикация не запущена");
          });
      });
      boxEl.appendChild(go);
      refreshGo();
      row.appendChild(boxEl);
    });
    wrap.appendChild(row);
    if (window.RUZA_ONLINE) {
      wrap.appendChild(el("div", "pub-hint",
        "Публичная копия отправляет команду на основную панель. Сама "
        + "публикация идёт с машины владельца и только по отмеченным сетям."));
    }
    return wrap;
  }


  /* ---------- хвост блока: режим шага и правки владельца ---------- */
  /* Галочка «делать автоматически» и окошко для правок стоят внизу каждого
     блока. Галочка верхней шапки проставляет их все сразу; снятая галочка
     одного шага означает, что этот шаг встанет и будет ждать владельца. */
  function blockOptionsEl(b, i) {
    var box = el("div", "block-opts");

    var head = el("div", "opts-head");
    var lbl = el("label", "chk");
    var tick = el("input");
    tick.type = "checkbox";
    tick.checked = b.auto === true;
    tick.addEventListener("change", function () { setStepAuto(b, i, tick.checked); });
    lbl.appendChild(tick);
    lbl.appendChild(el("span", null, "делать автоматически"));
    head.appendChild(lbl);
    /* У шага, который делает агент, галочка не запускает ничего: панель таким
       шагом не управляет. Обещать «шаг пойдёт сам» здесь нельзя — она значит
       «не останавливаться после него» и ровно это делает. */
    head.appendChild(el("span", "opts-hint", b.agent_step
      ? (b.auto
          ? "после этого шага агент идёт дальше без остановки"
          : "агент остановится после этого шага и будет ждать вас")
      : (b.auto
          ? "шаг пойдёт сам, без остановки"
          : "шаг встанет и будет ждать вас")));
    box.appendChild(head);

    var ta = el("textarea", "edit note");
    ta.placeholder = b.note_hint ||
      "правки, дополнения, изменения, предложения по этому шагу";
    ta.value = b.note || "";
    ta.dataset.key = "note:" + (b.id || i);
    ta.dataset.saved = ta.value;
    /* Подсказка стоит над окошком, а не только в placeholder: набранный
       текст placeholder стирает, а вопрос «где сказать, что цитата не та»
       владелец задаёт уже после того, как начал писать. */
    if (b.note_hint) box.appendChild(el("div", "opts-hint note-hint", b.note_hint));
    box.appendChild(ta);

    var row = el("div", "row");
    var save = el("button", "btn btn-fix", "Сохранить правку");
    save.addEventListener("click", function () { saveNote(b, ta, save); });
    row.appendChild(save);
    box.appendChild(row);
    return box;
  }

  function setStepAuto(b, i, auto) {
    if (window.RUZA_ONLINE) {
      /* Публичная копия отправляет намерение, а не зовёт loopback. */
      postAnswer({ kind: "mode", block: b.id || "", auto: !!auto }, function (ok) {
        toast(ok ? "Галочка записана — машина владельца применит её"
                 : "Не принято — галочка не записана");
        if (!ok) rerender();
      });
      return;
    }
    post("/mode", { block: b.id || null, auto: auto }, function (res) {
      toast(res.message || "шаг сохранён");
      rerender();
    }, function () {
      toast("Управляющий сервер недоступен — галочка не сохранена");
      rerender();
    });
  }

  function saveNote(b, ta, btn) {
    btn.disabled = true;
    // Состояние намеренно не подменяем: правка уходит на сервер, а страница
    // остаётся такой, какой её видит владелец, пока он печатает.
    if (window.RUZA_ONLINE) {
      postAnswer({ kind: "note", block: b.id || "", text: ta.value },
        function (ok) {
          if (ok) {
            ta.dataset.saved = ta.value;
            toast("Правка записана — машина владельца применит её");
          } else {
            toast("Не принято — правка не записана. Попробуйте ещё раз");
          }
          btn.disabled = false;
        });
      return;
    }
    fetch(CONTROL + "/note", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ block: b.id || null, text: ta.value })
    }).then(function (r) { return r.json(); })
      .then(function (res) {
        ta.dataset.saved = ta.value;
        toast(res.message || "правка сохранена");
      })
      .catch(function () {
        toast("Не удалось сохранить — нет связи с управляющим сервером");
      })
      .then(function () { btn.disabled = false; });
  }

  /* ---------- одобрение ---------- */
  /* Правило владельца 21.10.2026: согласие этапное — свой «да/нет» внизу
     КАЖДОГО блока. Раньше ответ был только у блока цитаты, и на остальных
     шагах сказать «нет» было нечем. */
  function approvalEl(b, i) {
    var box = el("div", "card approval");
    box.appendChild(el("div", "k", "да / нет по этому шагу"));

    if (b.approved_at) {
      /* «Одобрено» — такая же галочка, как «делать автоматически», а не только
         строка состояния: владелец 2026-10-23 попросил видеть её отмеченной по
         умолчанию на каждом шаге. Снятие — это «нет», поэтому сначала вопрос. */
      var doneLbl = el("label", "chk");
      var doneBox = el("input");
      doneBox.type = "checkbox";
      doneBox.checked = true;
      doneBox.addEventListener("change", function () {
        if (doneBox.checked) return;
        doneBox.checked = true;
        showModal("Снять одобрение?",
          "Шаг снова будет ждать вашего ответа. У блока цитаты это отменяет и "
          + "отметку в манифесте: без неё выпуск не собирается.",
          "Снять одобрение", function () { sendAction("unapprove", b, i); });
      });
      doneLbl.appendChild(doneBox);
      doneLbl.appendChild(el("span", null, "Одобрено"));
      box.appendChild(doneLbl);
      box.appendChild(el("div", "v", "✔ одобрено " + b.approved_at));
      if (b.approval_hint) box.appendChild(el("div", "q-src", b.approval_hint));
      var undo = el("div", "row");
      var back = el("button", "btn btn-no", "↺ Снять одобрение");
      back.addEventListener("click", function () {
        showModal("Снять одобрение?",
          "Шаг снова будет ждать вашего ответа. У блока цитаты это отменяет и отметку в манифесте: без неё выпуск не собирается.",
          "Снять одобрение", function () { sendAction("unapprove", b, i); });
      });
      undo.appendChild(back);
      box.appendChild(undo);
      return box;
    }

    if (b.status === "rejected") {
      box.appendChild(el("div", "v",
        "✕ отклонено" + (b.rejected_at ? " " + b.rejected_at : "")));
    }

    var row = el("div", "row");
    var ok = el("button", "btn btn-ok", "✔ Одобряю");
    var no = el("button", "btn btn-no", "✕ Не одобряю");
    var fx = el("button", "btn btn-fix", "✎ Исправить");
    ok.addEventListener("click", function () { askConfirm(b, i, "approve"); });
    no.addEventListener("click", function () { askConfirm(b, i, "reject"); });
    fx.addEventListener("click", function () { askConfirm(b, i, "fix"); });
    row.appendChild(ok); row.appendChild(no); row.appendChild(fx);
    box.appendChild(row);
    if (b.approval_hint) box.appendChild(el("div", "q-src", b.approval_hint));
    box.appendChild(el("div", "q-src",
      "Одобрить можно также голосом («да») или текстом в боте @RuzaBaruz_bot."));
    return box;
  }

  /* Текст, набранный в окошке правок этого блока. Ответ уходит вместе с ним,
     чтобы «не одобряю» не приходилось объяснять дважды. */
  function noteTextFor(b) {
    var ta = document.querySelector(
      'textarea[data-key="note:' + (b.id || "") + '"]');
    return ta ? ta.value : (b.note || "");
  }

  /* ---------- попап ---------- */
  function askConfirm(b, i, action) {
    var name = "«" + (b.title || ("шаг " + (i + 1))) + "»";
    /* Блок 0 — вход владельца, а не шаг конвейера: «исправить» здесь значит
       «вот моя цитата, собирай из неё», поэтому и вопрос другой. Обещать
       «задача вернётся агенту» значило бы описать не то, что произойдёт. */
    if (b.id === "idea" && action === "fix") {
      showModal(
        "Собрать выпуск из вашей цитаты?",
        "Цитата и автор из примечания станут основой выпуска: график цитат на "
        + "этот день больше не используется, а сборка пойдёт заново с этапа 1. "
        + "Если цитата не читается, панель скажет, чего не хватает, и ничего "
        + "не запустит.",
        "Собирать из моей цитаты",
        function () { sendAction(action, b, i); });
      return;
    }
    var T = {
      approve: ["Одобрить " + name + "?",
        "Отметка об одобрении запишется в этот шаг. У блока цитаты это ещё и "
        + "команда собирать выпуск — озвучка и монтаж начнутся сразу.",
        "Да, одобряю"],
      reject: ["Не одобрять " + name + "?",
        "Шаг вернётся агенту вместе с примечанием из окошка внизу блока. "
        + "Для блока цитаты: выпуск не собирается, нужна другая цитата.",
        "Подтвердить"],
      fix: ["Отправить " + name + " на исправление?",
        "Задача вернётся агенту с пометкой «исправить» и примечанием из "
        + "окошка внизу блока.", "Подтвердить"]
    }[action];
    showModal(T[0], T[1], T[2], function () { sendAction(action, b, i); });
  }

  function showModal(title, text, okLabel, onOk) {
    var mask = document.getElementById("modalMask");
    var box = mask.querySelector(".modal");
    box.querySelector("h2").textContent = title;
    box.querySelector("p").textContent = text;
    var okb = box.querySelector(".m-ok");
    var nob = box.querySelector(".m-no");
    okb.textContent = okLabel;
    okb.onclick = function () { mask.classList.remove("show"); onOk(); };
    nob.onclick = function () { mask.classList.remove("show"); toast("Отменено"); };
    mask.classList.add("show");
  }

  function sendAction(action, b, i) {
    /* Ответ показываем сразу, не дожидаясь сервера: «не одобряю» — это
       отклонённый шаг, а не «ожидание одобрения», как было раньше у любого
       нажатия. */
    if (action === "approve") {
      b.status = "waiting"; b.progress = 92; rerender();
    } else if (action === "reject") {
      b.status = "rejected"; rerender();
    } else if (action === "unapprove") {
      b.status = "waiting"; b.progress = 92; rerender();
    }

    var note = noteTextFor(b);

    /* Публичная копия зовёт не loopback владельца, которого у зрителя нет, а
       приёмник на хостинге: ответ ложится строкой в очередь, машина владельца
       забирает его и применяет — тем же путём, что ответы стоп-линий. */
    if (window.RUZA_ONLINE) {
      /* «Нет» без примечания хостинг не примет: answer.php требует текст,
         иначе непонятно, что именно не так. Без этой проверки кнопка
         отвечала бы «Не принято — попробуйте ещё раз», не сказав, чего не
         хватает. Возвращаем шаг в его настоящее состояние и говорим прямо. */
      if (action === "reject" && !note.trim()) {
        delete pendingBlock[b.id];
        toast("Сначала напишите примечание в окошке блока — без него отказ "
              + "не уйдёт");
        refresh();
        return;
      }
      var shownStatus = action === "reject" ? "rejected" : "waiting";
      if (b.id && action !== "fix") {
        pendingBlock[b.id] = { status: shownStatus, at: Date.now() };
        rerender();
      }
      /* Очередь говорит на своём языке: `answer.php` принимает только
         `yes|no|fix|unapprove` и отвечает 400 на всё прочее. Здесь же лежало
         имя действия панели (`approve`/`reject`), поэтому «Одобряю» и
         «Не одобряю» на публичной копии не записывались вовсе: кнопка
         показывала «Отправлено», а строка до машины владельца не доезжала. */
      var wire = { approve: "yes", reject: "no",
                   fix: "fix", unapprove: "unapprove" }[action] || action;
      postAnswer({
        block: b.id, answer: wire, note: note,
        page: String(location.pathname || "")
      }, function (ok) {
        if (ok) {
          toast("Ответ записан. Машина владельца заберёт его и применит, когда "
                + "монтажная панель запущена; нажатие видно сразу");
          return;
        }
        if (b.id && pendingBlock[b.id]) delete pendingBlock[b.id];
        toast("Не принято — ответ не записан. Попробуйте ещё раз");
        refresh();
      });
      return;
    }

    fetch(CONTROL + "/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: action, block: i, id: b.id || null,
                             note: note })
    }).then(function (r) { return r.json(); })
      .then(function (res) {
        toast(res.message || ("Отправлено: " + action));
        if (res.state) { applyState(res.state); } else refresh();
      })
      .catch(function () {
        toast("Управляющий сервер недоступен — команда не отправлена");
        if (b.status === "waiting") { b.status = "running"; rerender(); }
      });
  }

  function saveText(ta, btn) {
    btn.disabled = true;
    if (window.RUZA_ONLINE) {
      /* Текст озвучки с публичной копии: только narration.txt, только текст.
         Машина владельца запишет его тем же /edit, что и своя панель. */
      postAnswer({ kind: "edit", path: ta.dataset.path || "narration.txt",
                   text: ta.value }, function (ok) {
        if (ok) {
          ta.dataset.saved = ta.value;
          toast("Текст записан — машина владельца применит правку");
        } else {
          toast("Не принято — текст не записан. Попробуйте ещё раз");
        }
        btn.disabled = false;
      });
      return;
    }
    fetch(CONTROL + "/edit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: ta.dataset.path, text: ta.value })
    }).then(function (r) { return r.json(); })
      .then(function (res) {
        ta.dataset.saved = ta.value;
        toast(res.message || "Текст сохранён");
      })
      .catch(function () { toast("Не удалось сохранить — нет связи с управляющим сервером"); })
      .then(function () { btn.disabled = false; });
  }

  /* ---------- стоп-линии ---------- */
  /* Три порога утверждённого процесса. Стоят между блоками, а не в подвале:
     владелец видит, что дальше работа не пойдёт, ровно на том месте, где она
     встанет. Снять порог может только он.

     Ответ — две галочки. «ДА» означает «согласовано» и снимает порог сразу.
     «НЕТ» раскрывает примечание: что именно исправить или доработать. Эта
     строка уходит агенту прямой командой по кнопке «ОТПРАВИТЬ». Микрофон в
     правом нижнем углу записывает голос: короткое «да» считается согласием,
     всё остальное ложится в примечание и ждёт подтверждения — распознанный
     на слух текст нельзя отправлять без проверки. */
  function stopAfter(blockId) {
    var list = state.stop_lines || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].after === blockId) return list[i];
    }
    return null;
  }

  /* Выбор, сделанный в браузере, переживает перерисовку раз в четыре секунды.
     Пока ответ не записан на сервере, он лежит ещё и в localStorage: владелец
     может обновить страницу, а галочка и набранное примечание останутся. */
  var stopUi = {};
  var STOP_PENDING_KEY = "ruza.stop.pending:" + location.pathname;

  function stopPendingAll() {
    try {
      var raw = window.localStorage.getItem(STOP_PENDING_KEY);
      var data = raw ? JSON.parse(raw) : {};
      return data && typeof data === "object" ? data : {};
    } catch (e) {
      return {};
    }
  }

  function stopPending(n) {
    var item = stopPendingAll()[String(n)];
    return item && typeof item === "object" ? item : null;
  }

  function stopPendingSet(n, value) {
    var all = stopPendingAll();
    all[String(n)] = value;
    try {
      window.localStorage.setItem(STOP_PENDING_KEY, JSON.stringify(all));
    } catch (e) { /* приватный режим: обойдёмся состоянием страницы */ }
  }

  function stopPendingClear(n) {
    var all = stopPendingAll();
    delete all[String(n)];
    try {
      window.localStorage.setItem(STOP_PENDING_KEY, JSON.stringify(all));
    } catch (e) { /* нечего чистить */ }
  }

  function stopNormalize(text) {
    return String(text || "").toLowerCase()
      .replace(/[.,!?;:…—–-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  var STOP_YES = /^(да|да согласовано|согласовано|согласен|согласна|одобряю|подтверждаю|всё верно|все верно|принимаю|да всё верно|да все верно|да всё согласовано|да все согласовано)$/;
  var STOP_NOT_YES = /(^|\s)(нет|не\s|исправ|доработ|передел|помен|измен|убрать|добав)/;

  function stopVoiceIsYes(text) {
    var t = stopNormalize(text);
    if (!t || t.length > 48) return false;
    if (STOP_NOT_YES.test(t)) return false;
    return STOP_YES.test(t);
  }

  function stopLineEl(s) {
    var pending = stopPending(s.n);
    var serverYes = !!s.released_at || s.answer === "yes";
    if (pending && (serverYes || s.answer === pending.answer)) {
      stopPendingClear(s.n);
      pending = null;
    }
    var serverNo = !serverYes && s.answer === "no";
    var localYes = !serverYes && !!pending && pending.answer === "yes";
    var localNo = !serverYes && !localYes &&
      (serverNo || (!!pending && pending.answer === "no"));
    var yes = serverYes || localYes;
    var answeredAt = s.released_at || s.answered_at || (pending && pending.at) || "";

    var box = el("div", "stopline" + (yes ? " released" : ""));
    var head = el("div", "stop-head");
    head.appendChild(el("span", "stop-tag", "СТОП-ЛИНИЯ " + s.n));
    head.appendChild(el("span", "stop-title", s.title || ""));
    head.appendChild(el("span", "stop-state",
      yes
        ? (s.released_at ? "согласовано " + s.released_at : "согласовано · ждёт записи")
        : (localNo ? "на доработке" : "ожидает вашего решения")));
    box.appendChild(head);
    box.appendChild(el("div", "stop-text", s.text || ""));

    if (yes) {
      box.appendChild(el("div", "stop-done",
        "✔ Владелец согласовал" + (answeredAt ? " · " + answeredAt : "")));
      return box;
    }

    if (serverNo || localNo) {
      var record = el("div", "stop-record");
      record.appendChild(el("b", null, "Отправлено на доработку"));
      var when = s.answered_at || (pending && pending.at) || "";
      if (when) record.appendChild(el("span", "stop-record-at", " · " + when));
      var recorded = s.note || (pending && pending.note) || "";
      if (recorded) record.appendChild(el("div", "stop-record-note", recorded));
      box.appendChild(record);
    }

    var ui = stopUi[s.n] || {};
    var choice = ui.choice || (localNo ? "no" : "");

    var answer = el("div", "stop-answer");
    var lblYes = el("label", "chk stop-chk stop-yes");
    var yesBox = el("input");
    yesBox.type = "checkbox";
    yesBox.checked = choice === "yes";
    lblYes.appendChild(yesBox);
    lblYes.appendChild(el("span", null, "ДА"));
    var lblNo = el("label", "chk stop-chk stop-no");
    var noBox = el("input");
    noBox.type = "checkbox";
    noBox.checked = choice === "no";
    lblNo.appendChild(noBox);
    lblNo.appendChild(el("span", null, "НЕТ"));
    answer.appendChild(lblYes);
    answer.appendChild(lblNo);
    answer.appendChild(el("span", "stop-hint",
      "«ДА» — согласовано, этап идёт дальше. «НЕТ» — примечание агенту."));
    var voice = el("span", "stop-voice", "");
    answer.appendChild(voice);
    box.appendChild(answer);

    var noteBox = el("div", "stop-note-box" + (choice === "no" ? " show" : ""));
    var ta = el("textarea", "edit note stop-note");
    ta.placeholder = "что исправить или доработать: прямая команда агенту";
    ta.value = s.note || (pending && pending.note) || "";
    ta.dataset.key = "stop-note:" + s.n;
    ta.dataset.saved = ta.value;
    noteBox.appendChild(ta);
    var actions = el("div", "stop-note-actions");
    var send = el("button", "btn btn-send", "ОТПРАВИТЬ");
    actions.appendChild(send);
    actions.appendChild(el("span", "stop-note-hint",
      "команда уйдёт агенту и вернёт этап на доработку"));
    noteBox.appendChild(actions);
    box.appendChild(noteBox);

    var mic = el("button", "stop-mic", "🎤");
    mic.type = "button";
    mic.setAttribute("aria-label", "Записать команду голосом");
    mic.title = "Записать команду голосом";
    box.appendChild(mic);

    var busy = false;

    function sendStop(answerValue, noteText, transcript) {
      if (busy) return;
      noteText = String(noteText || "").trim();
      if (answerValue === "no" && !noteText) {
        toast("Напишите, что исправить или доработать");
        noteBox.classList.add("show");
        ta.focus();
        return;
      }
      busy = true;
      yesBox.disabled = true;
      noBox.disabled = true;
      send.disabled = true;
      mic.disabled = true;
      send.textContent = "ОТПРАВЛЯЮ…";

      function done(message) {
        toast(message);
        setTimeout(rerender, 600);
      }

      function failed(message) {
        busy = false;
        yesBox.disabled = false;
        noBox.disabled = false;
        send.disabled = false;
        mic.disabled = false;
        send.textContent = "ОТПРАВИТЬ";
        toast(message);
      }

      if (window.RUZA_ONLINE) {
        var body = {
          stop: String(s.n),
          answer: answerValue,
          note: noteText,
          transcript: String(transcript || ""),
          page: location.pathname
        };
        fetch("answer.php?ts=" + Date.now(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body)
        }).then(function (r) { return r.json(); })
          .then(function (res) {
            if (!res || res.ok !== true) throw new Error((res && res.error) || "отказ");
            stopPendingSet(s.n, {
              answer: answerValue,
              note: noteText,
              at: res.at || new Date().toLocaleString("ru-RU")
            });
            done(answerValue === "yes"
              ? "Согласовано — ответ отправлен агенту"
              : "Примечание отправлено — этап вернётся на доработку");
          })
          .catch(function (err) {
            failed("Не удалось отправить ответ: " + (err.message || "нет связи"));
          });
        return;
      }

      post("/action", {
        action: "stop-note",
        stop: s.n,
        answer: answerValue,
        note: noteText,
        transcript: String(transcript || "")
      }, function (res) {
        stopUi[s.n] = { choice: answerValue };
        done(res.message || (answerValue === "yes"
          ? "стоп-линия снята" : "примечание отправлено агенту"));
      }, function () {
        failed("Управляющий сервер недоступен — ответ не записан");
      });
    }

    function setChoice(value, transcript) {
      // Голосовая команда — это ещё и свидетельство: расшифровка уходит
      // вместе с ответом, даже если владелец поправил примечание руками.
      var spoken = typeof transcript === "string" ? transcript : "";
      stopUi[s.n] = { choice: value, transcript: spoken };
      yesBox.checked = value === "yes";
      noBox.checked = value === "no";
      noteBox.classList.toggle("show", value === "no");
      if (value === "yes") {
        sendStop("yes", "", spoken);
      } else if (value === "no") {
        ta.focus();
      }
    }

    yesBox.addEventListener("change", function () {
      if (yesBox.checked) setChoice("yes");
      else if (!noBox.checked) stopUi[s.n] = { choice: "" };
    });
    noBox.addEventListener("change", function () {
      if (noBox.checked) setChoice("no");
      else if (!yesBox.checked) {
        stopUi[s.n] = { choice: "" };
        noteBox.classList.remove("show");
      }
    });
    send.addEventListener("click", function () {
      var uiNow = stopUi[s.n] || {};
      sendStop("no", ta.value, uiNow.transcript || "");
    });

    /* Голос: распознавание живёт в браузере (Web Speech API, ru-RU).
       «Да» уходит согласием сразу; остальное — в примечание, но только
       после того, как владелец прочитает расшифровку и нажмёт кнопку. */
    var rec = null;
    mic.addEventListener("click", function () {
      var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) {
        toast("Этот браузер не записывает голос. Наберите примечание текстом.");
        return;
      }
      if (rec) {
        try { rec.stop(); } catch (e) { /* уже остановлен */ }
        return;
      }
      try {
        rec = new SR();
      } catch (e) {
        toast("Микрофон недоступен в этом браузере");
        rec = null;
        return;
      }
      var finalText = "";
      rec.lang = "ru-RU";
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      mic.classList.add("rec");
      voice.textContent = "слушаю…";
      rec.onresult = function (ev) {
        var interim = "";
        for (var i = ev.resultIndex; i < ev.results.length; i++) {
          var r = ev.results[i];
          if (r.isFinal) finalText += r[0].transcript + " ";
          else interim += r[0].transcript + " ";
        }
        voice.textContent = (finalText + interim).trim() || "слушаю…";
      };
      rec.onerror = function (ev) {
        var reason = {
          "not-allowed": "Разрешите доступ к микрофону в браузере",
          "service-not-allowed": "Браузер не пустил к распознаванию речи",
          "no-speech": "Речь не расслышана — попробуйте ещё раз",
          "audio-capture": "Микрофон не найден",
          "network": "Распознавание речи недоступно в этой сети"
        }[ev.error] || ("Ошибка микрофона: " + ev.error);
        toast(reason);
        voice.textContent = reason;
      };
      rec.onend = function () {
        mic.classList.remove("rec");
        rec = null;
        var text = finalText.trim();
        if (!text) return;
        voice.textContent = "распознано: " + text;
        if (stopVoiceIsYes(text)) {
          setChoice("yes", text);
          return;
        }
        setChoice("no", text);
        ta.value = text;
        ta.dataset.saved = "";
        ta.focus();
        toast("Проверьте распознанный текст и нажмите «ОТПРАВИТЬ».");
      };
      try {
        rec.start();
      } catch (e) {
        mic.classList.remove("rec");
        rec = null;
        toast("Не удалось включить микрофон");
      }
    });

    return box;
  }

  /* ---------- карта процесса ---------- */
  /* Приходит из генератора (landing.py → PROCESS), а не из манифеста выпуска:
     карта одна на все выпуски, и правка в одном месте правит все панели. */
  function processEl(p) {
    if (!p) return null;
    var box = el("details", "proc");
    // Folded on the first paint (owner's rule, 2026-10-21): the panel opens on
    // the working stages, not on a wall of reference text. A click on the title
    // unfolds the map; the choice survives the four-second repaint.
    var sum = el("summary");
    sum.appendChild(el("span", "proc-title", p.title || "Утверждённый процесс"));
    if (p.source) sum.appendChild(el("span", "proc-src", p.source));
    box.appendChild(sum);
    if (p.lead) box.appendChild(el("p", "proc-lead", p.lead));

    if (p.frames && p.frames.length) {
      box.appendChild(el("h4", null, "Пять опорных кадров"));
      var scroll = el("div", "proc-scroll");
      var table = el("table", "proc-table");
      var thead = el("thead");
      var hr = el("tr");
      ["#", "кадр", "меняется", "остаётся неизменным", "замеры"].forEach(function (h) {
        hr.appendChild(el("th", null, h));
      });
      thead.appendChild(hr);
      table.appendChild(thead);
      var tb = el("tbody");
      p.frames.forEach(function (f) {
        var tr = el("tr");
        tr.appendChild(el("td", "fr-n", f.n));
        tr.appendChild(el("td", null, f.name));
        tr.appendChild(el("td", null, f.changes));
        tr.appendChild(el("td", null, f.keeps));
        tr.appendChild(el("td", null, f.measure));
        tb.appendChild(tr);
      });
      table.appendChild(tb);
      scroll.appendChild(table);
      box.appendChild(scroll);
    }

    if (p.generation && p.generation.length) {
      box.appendChild(el("h4", null, "Порядок генерации"));
      var ol = el("ol");
      p.generation.forEach(function (line) { ol.appendChild(el("li", null, line)); });
      box.appendChild(ol);
    }

    if (p.assembly) {
      box.appendChild(el("h4", null, "Порядок вставки и сборка"));
      box.appendChild(el("p", "proc-lead", p.assembly));
    }

    if (p.rules && p.rules.length) {
      box.appendChild(el("h4", null, "Правила работы по этапам"));
      var rules = el("ol");
      p.rules.forEach(function (line) { rules.appendChild(el("li", null, line)); });
      box.appendChild(rules);
    }
    return box;
  }

  function renderProcess() {
    var host = document.getElementById("process");
    if (!host) return;
    // The page repaints every four seconds. Rebuilding the map must not fold it
    // under the owner who opened it — only an explicit click changes the state.
    var prev = host.querySelector("details.proc");
    var wasOpen = prev ? prev.open : false;
    host.textContent = "";
    var box = processEl(state.process);
    if (!box) return;
    // Hidden by default; only an owner who opened it keeps it open.
    if (wasOpen) box.open = true;
    host.appendChild(box);
  }

  /* ---------- индекс ---------- */
  function renderIndex() {
    var host = document.getElementById("index");
    host.textContent = "";
    var head = el("div", "idx-head");
    head.appendChild(el("span", null, "Индекс шагов"));
    var count = el("span", null, "");
    head.appendChild(count);
    host.appendChild(head);

    var done = 0;
    (state.blocks || []).forEach(function (b, i) {
      if (b.status === "done") done++;
      var row = el("div", "idx-row r-" + (b.status || "queued"));
      if (openSet[i]) row.classList.add("open");

      var sum = el("div", "idx-sum");
      sum.appendChild(el("div", "dot"));
      sum.appendChild(el("div", "t", badgeFor(b, i) + " " + (b.title || "")));
      var note = (b.note || "").trim();
      sum.appendChild(el("div", "s",
        (STATUS_TEXT[b.status] || b.status || "ожидает") + (note ? " · есть правки" : "")));
      sum.addEventListener("click", function () { row.classList.toggle("open"); });
      row.appendChild(sum);

      var det = el("div", "idx-detail");
      var ul = el("ul");
      if (note) ul.appendChild(el("li", null, "правки владельца: " + note));
      var logs = b.log || [];
      if (logs.length) logs.forEach(function (l) { ul.appendChild(el("li", null, l)); });
      else if (!note) ul.appendChild(el("li", null, "— действий пока нет —"));
      det.appendChild(ul);
      row.appendChild(det);
      host.appendChild(row);

      // Порог в индексе стоит там же, где в колонке: между двумя этапами.
      var gate = stopAfter(b.id);
      if (gate) {
        var grow = el("div", "idx-row idx-stop" + (gate.released_at ? " released" : ""));
        var gsum = el("div", "idx-sum");
        gsum.appendChild(el("div", "dot"));
        gsum.appendChild(el("div", "t", gate.title || ("Стоп-линия " + gate.n)));
        gsum.appendChild(el("div", "s",
          gate.released_at ? "снята " + gate.released_at : "ожидает «да» владельца"));
        grow.appendChild(gsum);
        host.appendChild(grow);
      }
    });
    count.textContent = done + " из " + (state.blocks || []).length;
  }

  /* ---------- финишный отчёт по выпуску ---------- */
  /* Владелец 2026-10-21: блок «Одобрение» не играл роли, его место занял
     отчёт под индексом шагов. Отчёт приходит готовым в state.report — он
     считается из того же манифеста, что сетка этапа 13, и здесь только
     раскладывается по строкам. Ни одного собственного состояния у него нет,
     поэтому разойтись с сеткой он не может. */
  function renderReport() {
    var host = document.getElementById("report");
    if (!host) return;
    host.textContent = "";
    var rep = state.report;
    if (!rep || !(rep.videos || []).length) {
      host.appendChild(el("div", "rep-empty",
        "Отчёт появится, когда в выпуске будут ролики."));
      return;
    }

    var head = el("div", "rep-head");
    var titles = el("div", "rep-titles");
    titles.appendChild(el("div", "rep-title", rep.title || "Финишный отчёт"));
    titles.appendChild(el("div", "rep-ep", rep.episode || ""));
    head.appendChild(titles);
    host.appendChild(head);
    if (rep.lead) host.appendChild(el("div", "rep-lead", rep.lead));

    var tiles = el("div", "rep-tiles");
    (rep.tiles || []).forEach(function (t) {
      var tile = el("div", "rep-tile" + (t.cls ? " " + t.cls : ""));
      tile.appendChild(el("div", "rep-tile-v", t.value || "—"));
      tile.appendChild(el("div", "rep-tile-l", t.label || ""));
      if (t.note) tile.appendChild(el("div", "rep-tile-n", t.note));
      tiles.appendChild(tile);
    });
    host.appendChild(tiles);

    var list = el("div", "rep-videos");
    (rep.videos || []).forEach(function (v) {
      var card = el("article", "rep-vid");

      var top = el("div", "rep-vid-head");
      var name = el("div", "rep-vid-name");
      name.appendChild(el("span", "rep-vid-lang", v.label || v.lang));
      name.appendChild(el("span", "rep-vid-code", v.lang));
      top.appendChild(name);
      top.appendChild(el("span", "rep-verdict " + (v.verdict_cls || ""),
        v.verdict || ""));
      card.appendChild(top);

      if (v.meta) card.appendChild(el("div", "rep-vid-meta", v.meta));
      if (v.quote) {
        var q = el("div", "rep-vid-quote", "«" + v.quote + "»");
        q.title = v.quote;
        card.appendChild(q);
      }

      var chs = el("div", "rep-chs");
      (v.channels || []).forEach(function (ch) {
        var row = el("div", "rep-ch" + (ch.cls ? " " + ch.cls : ""));
        row.appendChild(el("span", "rep-ch-name", ch.name));
        var text = ch.state_label || ch.state || "";
        if (ch.at) text += " · " + ch.at;
        row.appendChild(el("span", "rep-ch-state", text));
        if (ch.extra) row.appendChild(el("span", "rep-ch-extra", ch.extra));
        if (ch.reason) row.appendChild(el("span", "rep-ch-reason", ch.reason));
        if (ch.url) {
          row.appendChild(link(ch.url, "↗", "rep-ch-link"));
        }
        if (!ch.connected) row.title = "адаптер не подключён — публикация вручную";
        else if (ch.at) row.title = ch.name + ": " + text;
        chs.appendChild(row);
      });
      card.appendChild(chs);
      list.appendChild(card);
    });
    host.appendChild(list);

    if ((rep.notes || []).length) {
      var notes = el("ul", "rep-notes");
      rep.notes.forEach(function (n) { notes.appendChild(el("li", null, n)); });
      host.appendChild(notes);
    }
  }

  /* ---------- шапка: агент и режим панели ---------- */
  function paintHeader() {
    var agent = state.agent || {};
    var panel = document.getElementById("agentPanel");
    if (panel && agent.panel) panel.textContent = agent.panel;

    var avatar = document.getElementById("agentAvatar");
    if (avatar && avatar.tagName === "IMG" && agent.avatar
        && avatar.getAttribute("src") !== agent.avatar) {
      avatar.src = agent.avatar;
    }

    var mode = state.mode || "stepwise";
    Array.prototype.forEach.call(
      document.querySelectorAll("#modeBox input[data-mode]"),
      function (box) { box.checked = (box.dataset.mode === mode); }
    );
  }

  /* Галочки шапки — не независимые: режим один. Отметка одной снимает другую,
     а снять последнюю нельзя — панель всегда в каком-то режиме. */
  function wireModeBox() {
    var boxes = document.querySelectorAll("#modeBox input[data-mode]");
    Array.prototype.forEach.call(boxes, function (box) {
      box.addEventListener("change", function () {
        if (!box.checked) {
          box.checked = true;
          toast("Режим один: автоматически или пошагово");
          return;
        }
        Array.prototype.forEach.call(boxes, function (other) {
          if (other !== box) other.checked = false;
        });
        setPanelMode(box.dataset.mode === "auto");
      });
    });
  }

  function setPanelMode(auto) {
    if (window.RUZA_ONLINE) {
      postAnswer({ kind: "mode", block: "", auto: !!auto }, function (ok) {
        toast(ok ? "Режим записан — машина владельца применит его"
                 : "Не принято — режим не изменён");
        if (!ok) paintHeader();
      });
      return;
    }
    post("/mode", { block: null, auto: auto }, function (res) {
      toast(res.message || "режим сохранён");
      rerender();
    }, function () {
      toast("Управляющий сервер недоступен — режим не сохранён");
      paintHeader();
    });
  }

  /* ---------- недописанное не теряется ---------- */
  /* Живое обновление перерисовывает страницу целиком раз в четыре секунды.
     Без этого правка, набранная в окошке и ещё не сохранённая, исчезала бы
     прямо под рукой у владельца. */
  function collectDrafts() {
    var drafts = {};
    Array.prototype.forEach.call(
      document.querySelectorAll("textarea.edit[data-key]"),
      function (ta) {
        if (ta.value !== ta.dataset.saved) drafts[ta.dataset.key] = ta.value;
      }
    );
    return drafts;
  }

  function restoreDrafts(drafts) {
    Array.prototype.forEach.call(
      document.querySelectorAll("textarea.edit[data-key]"),
      function (ta) {
        if (Object.prototype.hasOwnProperty.call(drafts, ta.dataset.key)) {
          ta.value = drafts[ta.dataset.key];
        }
      }
    );
  }

  /* ---------- сборка ---------- */
  /* Плееры панель пересобирает вместе с блоками, и без снимка звук начинал
     заново каждые четыре секунды: дорожку нельзя было дослушать (владелец,
     21.10.2026). Снимок делается до очистки, возвращается после сборки. */
  function mediaSnapshot() {
    var saved = [];
    Array.prototype.forEach.call(
      document.querySelectorAll("#pipeline audio, #pipeline video"),
      function (m) {
        var src = m.getAttribute("src");
        if (!src) return;
        saved.push({
          src: src,
          time: m.currentTime || 0,
          paused: m.paused,
          ended: m.ended
        });
      }
    );
    return saved;
  }

  function restoreMedia(saved) {
    if (!saved.length) return;
    var bySrc = {};
    Array.prototype.forEach.call(
      document.querySelectorAll("#pipeline audio, #pipeline video"),
      function (m) {
        var src = m.getAttribute("src");
        if (src) bySrc[src] = m;
      }
    );
    saved.forEach(function (item) {
      var m = bySrc[item.src];
      if (!m) return;
      if (item.time > 0 && !item.ended) {
        /* Назначить `currentTime` до метаданных нельзя — ждём их, но только
           если их ещё нет: на готовом плеере `loadedmetadata` уже не придёт. */
        var seek = function () {
          try { m.currentTime = item.time; } catch (e) { /* метаданных нет */ }
        };
        if (m.readyState >= 1) { seek(); } else { m.addEventListener("loadedmetadata", seek); }
      }
      if (!item.paused && !item.ended) {
        var playing = m.play();
        if (playing && playing.catch) {
          playing.catch(function () { /* браузер запретил автозапуск — не поломка */ });
        }
      }
    });
  }

  function rerender() {
    var drafts = collectDrafts();
    var playing = mediaSnapshot();
    var host = document.getElementById("pipeline");
    host.textContent = "";
    var blocks = state.blocks || [];
    blocks.forEach(function (b, i) {
      host.appendChild(blockEl(b, i));
      var gate = stopAfter(b.id);
      if (gate) host.appendChild(stopLineEl(gate));
      if (i < blocks.length - 1) {
        var ar = el("div", "arrow" + (b.status === "done" ? " live" : ""));
        ar.appendChild(el("span", null, "▼"));
        host.appendChild(ar);
      }
    });
    document.getElementById("epTitle").textContent = state.title || "—";
    document.getElementById("lastUpdated").textContent =
      "обновлено " + new Date().toLocaleTimeString("ru-RU");
    renderProcess();
    paintHeader();
    // wireModeBox() was bound once at startup; rerender() rebuilds the header
    // checkboxes out of new DOM nodes, so their handlers were dropped. Every
    // click after the first refresh landed on a box nobody was listening to,
    // and paintHeader() then rendered both ticks checked. Rebind after every
    // paint, not just the first one.
    wireModeBox();
    restoreDrafts(drafts);
    renderIndex();
    renderReport();
    restoreMedia(playing);
    updateEtas();
  }

  function updateEtas() {
    var now = Date.now();
    Array.prototype.forEach.call(document.querySelectorAll(".eta"), function (n) {
      var started = Number(n.dataset.started), eta = Number(n.dataset.eta);
      if (!started || !eta) { n.textContent = ""; return; }
      var passed = (now - started) / 1000;
      var left = eta - passed;
      if (left <= 0) { n.textContent = "вот-вот"; return; }
      var mins = Math.floor(left / 60), secs = Math.round(left % 60);
      n.textContent = "осталось ~" + (mins ? mins + " мин " : "") + secs + " с";
    });
  }

  /* ---------- живое обновление ---------- */
  var lastStateJSON = JSON.stringify(state);

  /* Опрос идёт каждые четыре секунды, а данные меняются редко. Пересборка на
     каждый ответ рвала воспроизведение зря; сверка строки состояния делает
     такую пересборку редкой, а не постоянной. */
  function applyState(next) {
    if (!next) return;
    var key = JSON.stringify(next);
    if (key === lastStateJSON) return;
    lastStateJSON = key;
    state = next;
    rerender();
  }

  function refresh() {
    /* Публичная копия панели живёт без управляющего сервера: она читает
       state.json рядом с собой. Без этой ветки страница каждые четыре
       секунды стучалась бы в 127.0.0.1, которого у зрителя нет. */
    if (window.RUZA_ONLINE) {
      fetch("state.json", { cache: "no-store" })
        .then(function (r) { return r.json(); })
        .then(function (s) { applyState(s); })
        .catch(function () { /* остаётся вшитое состояние */ });
      return;
    }
    fetch(CONTROL + "/state")
      .then(function (r) { return r.json(); })
      .then(function (s) { applyState(s); })
      .catch(function () {
        fetch("state.json", { cache: "no-store" })
          .then(function (r) { return r.json(); })
          .then(function (s) { applyState(s); })
          .catch(function () { /* статический режим: вшитое состояние */ });
      });
  }

  /* ---------- тост ---------- */
  var toastTimer;
  function toast(msg) {
    var t = document.getElementById("toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("show"); }, 3200);
  }

  /* ---------- «Вчера»: прошлый выпуск ---------- */
  /* Владелец 27.10.2026: «на всех этапах отображается запоздалая вчерашняя
     цитата и ролики к ней. это надо перенести в раздел с кнопкой "вчера"».
     Прошлое открывается кнопкой и живёт своей карточкой; сегодняшние этапы
     остаются сегодняшними. Данные берутся у сервера по требованию — в
     сегодняшнюю страницу вчерашнее не вшивается. */
  var yesterdayLoaded = false;

  function yesterdayCard(ep) {
    var box = document.getElementById("yesterdayBox");
    while (box.firstChild) box.removeChild(box.firstChild);
    if (!ep) {
      box.appendChild(el("div", "y-meta", "Прошлых выпусков в папке нет."));
      return;
    }
    var head = el("div", "y-head");
    head.appendChild(el("div", "y-title", "Вчера · " + (ep.date || "")));
    head.appendChild(el("div", "y-ep", ep.id || ""));
    box.appendChild(head);
    var q = ep.quote || {};
    if (q.text) {
      box.appendChild(el("p", "y-quote", "«" + q.text + "»"));
      // Библиографическая ссылка у Хемингуэя — абзац на 400 знаков; в
      // карточке прошлого выпуска она нужна как происхождение цитаты, а не
      // как стена текста.
      var source = String(q.source || "");
      if (source.length > 110) source = source.slice(0, 110).replace(/[\s,;.—-]+$/, "") + "…";
      var src = [q.author, source].filter(Boolean).join(" — ");
      if (src) box.appendChild(el("p", "y-src", src));
    }
    if (ep.video) {
      var v = document.createElement("video");
      v.className = "y-video";
      v.controls = true;
      v.preload = "metadata";
      v.playsInline = true;
      var s = document.createElement("source");
      s.src = "/" + String(ep.video).replace(/^\/+/, "");
      s.type = "video/mp4";
      v.appendChild(s);
      box.appendChild(v);
    }
    var meta = [];
    if (ep.duration_seconds) meta.push("ролик " + fmtSeconds(ep.duration_seconds));
    if (ep.languages && ep.languages.length) meta.push("дорожек: " + ep.languages.length);
    if (ep.blocks_total) meta.push("шагов закрыто: " + ep.blocks_done + " из " + ep.blocks_total);
    if (meta.length) box.appendChild(el("div", "y-meta", meta.join(" · ")));
  }

  function toggleYesterday() {
    var box = document.getElementById("yesterdayBox");
    if (!box.hidden) { box.hidden = true; return; }
    box.hidden = false;
    if (yesterdayLoaded) return;
    fetch(CONTROL + "/yesterday")
      .then(function (r) { return r.json(); })
      .then(function (data) {
        yesterdayLoaded = true;
        yesterdayCard(data && data.episode);
      })
      .catch(function () {
        toast("Прошлый выпуск не открылся: нет управляющего сервера");
      });
  }

  /* ---------- пуск ---------- */
  document.addEventListener("DOMContentLoaded", function () {
    var clock = document.getElementById("clock");
    function tick() { clock.textContent = new Date().toLocaleTimeString("ru-RU"); }
    tick(); setInterval(tick, 1000);
    setInterval(updateEtas, 1000);

    // rerender() rebinds the header checkboxes, so it is the only place they
    // get wired. Calling wireModeBox() here too would bind them twice.
    rerender();
    document.getElementById("btnRefresh").addEventListener("click", function () {
      refresh(); toast("Обновлено");
    });
    var btnYesterday = document.getElementById("btnYesterday");
    if (btnYesterday) {
      // Публичная копия панели живёт без управляющего сервера: /yesterday у
      // неё нет, и кнопка вела бы в пустоту.
      if (window.RUZA_ONLINE) btnYesterday.hidden = true;
      else btnYesterday.addEventListener("click", toggleYesterday);
    }
    setInterval(refresh, 4000);
  });
})();
