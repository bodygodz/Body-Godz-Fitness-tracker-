/* Which main-nav tabs each role sees, and the label for the current role.
   The page still refuses trainer roster data unless the signed-in account is a trainer. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.RoleNav = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var TRAINER_TABS = [
    { id: "overview", label: "Overview" },
    { id: "clients", label: "Clients" },
    { id: "calendar", label: "Calendar" },
    { id: "coach", label: "Chats" }
  ];
  var MEMBER_TABS = [
    { id: "today", label: "Home" },
    { id: "calendar", label: "My calendar" },
    { id: "workouts", label: "Workouts" },
    { id: "goals", label: "Goals" },
    { id: "meals", label: "Meals" }
  ];

  function roleLabel(role) {
    if (role === "trainer") return "Trainer";
    if (role === "client") return "Client";
    if (role === "solo") return "Personal";
    return "";
  }

  function mainTabs(role) {
    if (role === "trainer") return TRAINER_TABS.slice();
    var tabs = MEMBER_TABS.slice();
    if (role === "client") tabs.push({ id: "mytrainer", label: "My Trainer" });
    return tabs;
  }

  function tabShown(role, tabId) {
    return mainTabs(role).some(function (tab) { return tab.id === tabId; });
  }

  return {
    roleLabel: roleLabel,
    mainTabs: mainTabs,
    tabShown: tabShown
  };
});
