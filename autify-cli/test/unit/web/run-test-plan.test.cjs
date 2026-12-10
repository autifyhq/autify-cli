const assert = require("node:assert/strict");
const { test } = require("node:test");
const { runTest } = require("../../../dist/autify/web/runTest.js");

const plan = { workspaceId: 1, testPlanId: 9 };
const replacements = [
  {
    pattern_url: "https://one.example.invalid",
    replacement_url: "https://two.example.invalid",
  },
  {
    pattern_url: "https://three.example.invalid",
    replacement_url: "https://four.example.invalid",
  },
];
const input = { option: {}, urlReplacements: replacements };
const failure = new Error("synthetic plan start error");
const createFailure = new Error("synthetic replacement creation error");
const removeA = new Error("synthetic first cleanup error");
const removeB = new Error("synthetic second cleanup error");
const originalID = 99;

function fixture(settings = {}) {
  const events = [];
  const active = new Set([originalID]);
  let nextId = 10;
  return {
    active,
    events,
    client: {
      async createUrlReplacement(testPlanId, replacement) {
        assert.equal(testPlanId, plan.testPlanId);
        const id = nextId++;
        events.push(["create", id]);
        if (settings.createFailureAt === id) throw createFailure;
        assert.deepEqual(replacement, replacements[id - 10]);
        active.add(id);
        return { data: { id } };
      },
      async executeSchedule(testPlanId) {
        assert.equal(testPlanId, plan.testPlanId);
        events.push(["schedule"]);
        if (settings.scheduleError) throw settings.scheduleError;
        return { data: { data: { id: 123 } } };
      },
      async deleteUrlReplacement(testPlanId, id) {
        assert.equal(testPlanId, plan.testPlanId);
        events.push(["delete", id]);
        const error = settings.cleanupErrors?.get(id);
        if (error) throw error;
        assert.notEqual(id, originalID);
        assert.equal(active.delete(id), true);
      },
    },
  };
}

const createdBoth = [
  ["create", 10],
  ["create", 11],
];
const deleteBoth = [
  ["delete", 10],
  ["delete", 11],
];

test("success removes temporary rules and leaves pre-existing rules alone", async () => {
  const f = fixture();
  assert.deepEqual(await runTest(f.client, plan, input), {
    resultId: 123,
    capability: "configured by test plan",
  });
  assert.deepEqual(f.events, [...createdBoth, ["schedule"], ...deleteBoth]);
  assert.deepEqual([...f.active], [originalID]);
});

test("schedule failure removes both temporary rules and preserves the original error", async () => {
  const f = fixture({ scheduleError: failure });
  await assert.rejects(
    runTest(f.client, plan, input),
    (error) => error === failure
  );
  assert.deepEqual(f.events, [...createdBoth, ["schedule"], ...deleteBoth]);
  assert.deepEqual([...f.active], [originalID]);
});

test("creation failure rolls back earlier rules and does not start the plan", async () => {
  const f = fixture({ createFailureAt: 11 });
  await assert.rejects(
    runTest(f.client, plan, input),
    (error) => error === createFailure
  );
  assert.deepEqual(f.events, [...createdBoth, ["delete", 10]]);
  assert.deepEqual([...f.active], [originalID]);
});

test("if creation never succeeds there is nothing to remove", async () => {
  const f = fixture({ createFailureAt: 10 });
  await assert.rejects(
    runTest(f.client, plan, input),
    (error) => error === createFailure
  );
  assert.deepEqual(f.events, [["create", 10]]);
  assert.deepEqual([...f.active], [originalID]);
});

test("one cleanup failure does not prevent the next cleanup attempt", async () => {
  const f = fixture({ cleanupErrors: new Map([[10, removeA]]) });
  await assert.rejects(
    runTest(f.client, plan, input),
    (error) => error === removeA
  );
  assert.deepEqual(f.events, [...createdBoth, ["schedule"], ...deleteBoth]);
  assert.deepEqual([...f.active], [originalID, 10]);
});

test("both a schedule failure and a cleanup failure are preserved", async () => {
  const f = fixture({
    scheduleError: failure,
    cleanupErrors: new Map([[10, removeA]]),
  });
  await assert.rejects(runTest(f.client, plan, input), (error) => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [failure, removeA]);
    return true;
  });
  assert.deepEqual(f.events, [...createdBoth, ["schedule"], ...deleteBoth]);
  assert.deepEqual([...f.active], [originalID, 10]);
});

test("multiple cleanup errors are reported together after attempting them all", async () => {
  const f = fixture({
    cleanupErrors: new Map([
      [10, removeA],
      [11, removeB],
    ]),
  });
  await assert.rejects(runTest(f.client, plan, input), (error) => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [removeA, removeB]);
    return true;
  });
  assert.deepEqual(f.events, [...createdBoth, ["schedule"], ...deleteBoth]);
});

test("a plan that uses no temporary rules retains existing behavior", async () => {
  const f = fixture();
  const result = await runTest(f.client, plan, {
    option: {},
    urlReplacements: [],
  });
  assert.equal(result.resultId, 123);
  assert.deepEqual(f.events, [["schedule"]]);
  assert.deepEqual([...f.active], [originalID]);
});
