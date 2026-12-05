/* Which side a signed-in account may open, and which edits stay available
   while a trainer is looking at a linked client's app.
   The page gets the role from the server profile. This file does not. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.RoleGuard = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function accountRole(role) {
    return role === "trainer" || role === "client" ? role : "";
  }

  function sideAllowed(role, requested) {
    var account = accountRole(role);
    if (requested !== "trainer" && requested !== "client" && requested !== "solo") return false;
    if (account === "client") return requested === "client";
    if (account === "trainer") return requested === "trainer" || requested === "client";
    return requested === "trainer" || requested === "client" || requested === "solo";
  }

  function menuChoices(role) {
    if (accountRole(role) !== "trainer") return [];
    return [
      { id: "trainer", label: "Trainer" },
      { id: "client", label: "My client view" }
    ];
  }

  function viewAsAllowed(role, linked) {
    return accountRole(role) === "trainer" && linked === true;
  }

  function bannerText(name) {
    var who = String(name == null ? "" : name).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
    return "Viewing as " + (who || "client");
  }

  var CLIENT_OWNED = {
    weight: true,
    "meal-log": true,
    checkin: true,
    water: true,
    steps: true,
    note: true,
    "workout-log": true,
    photo: true,
    "personal-plan": true,
    profile: true
  };
  var TRAINER_WRITES = {
    assignment: true,
    message: true
  };

  function writeMode(action, viewingAs) {
    if (!viewingAs) return "edit";
    if (TRAINER_WRITES[action]) return "edit";
    if (CLIENT_OWNED[action]) return "readonly";
    return "readonly";
  }

  return {
    accountRole: accountRole,
    sideAllowed: sideAllowed,
    menuChoices: menuChoices,
    viewAsAllowed: viewAsAllowed,
    bannerText: bannerText,
    writeMode: writeMode
  };
});
