/* Logged-out nav: hover menus on a wide window, tap menus on a narrow one. */
(function () {
  var nav = document.getElementById("mktNav");
  if (!nav) return;
  var ham = document.getElementById("mktHam");
  var desktop = window.matchMedia("(min-width:1100px)");

  function setOpen(drop, on) {
    drop.classList.toggle("is-open", on);
    var btn = drop.querySelector(".mkt-dropbtn");
    if (btn) btn.setAttribute("aria-expanded", on ? "true" : "false");
  }
  function closeDrops(except) {
    nav.querySelectorAll(".mkt-drop.is-open").forEach(function (drop) {
      if (drop !== except) setOpen(drop, false);
    });
  }
  function closeMenu() {
    nav.classList.remove("is-open");
    if (ham) {
      ham.setAttribute("aria-expanded", "false");
      ham.setAttribute("aria-label", "Open menu");
    }
  }

  nav.querySelectorAll(".mkt-drop").forEach(function (drop) {
    var btn = drop.querySelector(".mkt-dropbtn");
    var timer;
    if (btn) {
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (desktop.matches) return;
        var on = !drop.classList.contains("is-open");
        closeDrops(drop);
        setOpen(drop, on);
      });
    }
    drop.addEventListener("mouseenter", function () {
      if (!desktop.matches) return;
      clearTimeout(timer);
      closeDrops(drop);
      setOpen(drop, true);
    });
    drop.addEventListener("mouseleave", function () {
      if (!desktop.matches) return;
      timer = setTimeout(function () { setOpen(drop, false); }, 140);
    });
    drop.addEventListener("focusin", function () {
      if (!desktop.matches) return;
      closeDrops(drop);
      setOpen(drop, true);
    });
    drop.addEventListener("focusout", function (e) {
      if (!desktop.matches) return;
      if (drop.contains(e.relatedTarget)) return;
      setOpen(drop, false);
    });
  });

  if (ham) {
    ham.addEventListener("click", function (e) {
      e.stopPropagation();
      var on = !nav.classList.contains("is-open");
      nav.classList.toggle("is-open", on);
      ham.setAttribute("aria-expanded", on ? "true" : "false");
      ham.setAttribute("aria-label", on ? "Close menu" : "Open menu");
      if (!on) closeDrops();
    });
  }

  nav.addEventListener("click", function (e) {
    var link = e.target.closest("a");
    if (!link || !nav.contains(link)) return;
    if (link.getAttribute("href") === "#") e.preventDefault();
    closeDrops();
    if (!desktop.matches) closeMenu();
  });

  document.addEventListener("click", function (e) {
    if (nav.contains(e.target)) return;
    closeDrops();
    if (!desktop.matches) closeMenu();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    closeDrops();
    if (nav.classList.contains("is-open")) {
      closeMenu();
      if (ham) ham.focus();
    }
  });
  function onDesktopChange() {
    closeDrops();
    closeMenu();
  }
  if (desktop.addEventListener) desktop.addEventListener("change", onDesktopChange);
  else if (desktop.addListener) desktop.addListener(onDesktopChange);

  var foot = document.getElementById("mktFoot");
  if (foot) {
    foot.addEventListener("click", function (e) {
      var link = e.target.closest("a");
      if (link && link.getAttribute("href") === "#") e.preventDefault();
    });
  }
})();
