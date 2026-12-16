// Closing west removes the selected route for 1 but its standby replaces it.
// Closing east for 2 leaves just one Lima route and also loses Rome.
// Losing Lima altogether requires dropping west, standby, and east (1+3+2).
// Keeping Rome's count needs express instead of closing east (1+3+5).
// Its route identity changes, so preserving each Rome tuple would be stricter.
export function held() {
  return {
    program: [
      "begin",
      ["relation", "running", ["route"]],
      ["relation", "express", ["route"]],
      ["relation", "serves", ["route", "city"]],
      [
        "fact",
        ["running", "west"],
        ["running", "standby"],
        ["running", "east"],
      ],
      ["rule", ["serves", "west", "Lima"], ["running", "west"]],
      [
        "rule",
        ["serves", "standby", "Lima"],
        ["running", "standby"],
        ["not", ["running", "west"]],
      ],
      [
        "rule",
        ["serves", "east", "Lima"],
        ["running", "east"],
        ["not", ["express", "east"]],
      ],
      [
        "rule",
        ["serves", "east", "Rome"],
        ["running", "east"],
        ["not", ["express", "east"]],
      ],
      [
        "rule",
        ["serves", "express-train", "Rome"],
        ["running", "east"],
        ["express", "east"],
      ],
    ],
    view: ["serves", "?route", "?city"],
    column: 1,
    tuples: [
      ["east", "Lima"],
      ["east", "Rome"],
      ["express-train", "Rome"],
      ["standby", "Lima"],
      ["west", "Lima"],
    ],
    actions: [
      { id: "close west", cost: 1, edit: ["retract", ["running", "west"]] },
      { id: "close east", cost: 2, edit: ["retract", ["running", "east"]] },
      {
        id: "cancel standby",
        cost: 3,
        edit: ["retract", ["running", "standby"]],
      },
      { id: "run express", cost: 5, edit: ["fact", ["express", "east"]] },
    ],
    selection: 4,
    expected: {
      before: ["Lima", "Lima", "Rome"],
      remove: 1,
      absent: 6,
      single: 2,
      protect: 9,
    },
  };
}
