/* eslint-disable camelcase -- Preserve the API request field names. */
import { describe, expect, it, jest } from "@jest/globals";
import type { WebClient } from "@autifyhq/autify-sdk";
import { runTest } from "../../src/autify/web/runTest";

const replacements = [
  {
    pattern_url: "https://example.test",
    replacement_url: "https://staging.test",
  },
  { pattern_url: "https://assets.test", replacement_url: "https://cdn.test" },
];
const testPlan = { workspaceId: 7, testPlanId: 21 };

const makeClient = () => {
  const createUrlReplacement = jest
    .fn<WebClient["createUrlReplacement"]>()
    .mockResolvedValueOnce({ data: { id: 51 } } as Awaited<
      ReturnType<WebClient["createUrlReplacement"]>
    >)
    .mockResolvedValueOnce({ data: { id: 52 } } as Awaited<
      ReturnType<WebClient["createUrlReplacement"]>
    >);
  const executeSchedule = jest
    .fn<WebClient["executeSchedule"]>()
    .mockResolvedValue({ data: { data: { id: 17 } } } as Awaited<
      ReturnType<WebClient["executeSchedule"]>
    >);
  const deleteUrlReplacement = jest.fn<WebClient["deleteUrlReplacement"]>();
  const client = {
    createUrlReplacement,
    executeSchedule,
    deleteUrlReplacement,
  } as unknown as WebClient;
  return {
    client,
    createUrlReplacement,
    deleteUrlReplacement,
    executeSchedule,
  };
};

describe("running a web test plan", () => {
  it("removes all temporary replacements after a scheduling error", async () => {
    const { client, deleteUrlReplacement, executeSchedule } = makeClient();
    const scheduleError = new Error("cannot schedule the test plan");
    executeSchedule.mockRejectedValueOnce(scheduleError);

    await expect(
      runTest(client, testPlan, { option: {}, urlReplacements: replacements })
    ).rejects.toBe(scheduleError);
    expect(deleteUrlReplacement.mock.calls).toEqual([
      [21, 51],
      [21, 52],
    ]);
  });

  it("removes replacements already created if the next creation fails", async () => {
    const {
      client,
      createUrlReplacement,
      deleteUrlReplacement,
      executeSchedule,
    } = makeClient();
    const creationError = new Error("cannot create second replacement");
    const extra = {
      pattern_url: "https://unused.test",
      replacement_url: "https://extra.test",
    };
    createUrlReplacement.mockReset();
    createUrlReplacement.mockResolvedValueOnce({ data: { id: 51 } } as Awaited<
      ReturnType<WebClient["createUrlReplacement"]>
    >);
    createUrlReplacement.mockRejectedValueOnce(creationError);

    await expect(
      runTest(client, testPlan, {
        option: {},
        urlReplacements: [...replacements, extra],
      })
    ).rejects.toBe(creationError);
    expect(createUrlReplacement).toHaveBeenCalledTimes(2);
    expect(deleteUrlReplacement.mock.calls).toEqual([[21, 51]]);
    expect(executeSchedule).not.toHaveBeenCalled();
  });

  it("keeps the scheduling error and attempts later cleanup when one deletion fails", async () => {
    const { client, deleteUrlReplacement, executeSchedule } = makeClient();
    const scheduleError = new Error("cannot schedule the test plan");
    executeSchedule.mockRejectedValueOnce(scheduleError);
    deleteUrlReplacement.mockRejectedValueOnce(new Error("cannot remove 51"));

    await expect(
      runTest(client, testPlan, { option: {}, urlReplacements: replacements })
    ).rejects.toBe(scheduleError);
    expect(deleteUrlReplacement.mock.calls).toEqual([
      [21, 51],
      [21, 52],
    ]);
  });

  it("still surfaces cleanup failure after a successful schedule", async () => {
    const { client, deleteUrlReplacement } = makeClient();
    const cleanupError = new Error("cannot remove 51");
    deleteUrlReplacement.mockRejectedValueOnce(cleanupError);

    await expect(
      runTest(client, testPlan, { option: {}, urlReplacements: replacements })
    ).rejects.toBe(cleanupError);
    expect(deleteUrlReplacement.mock.calls).toEqual([
      [21, 51],
      [21, 52],
    ]);
  });

  it("returns the result and removes replacements after a successful schedule", async () => {
    const { client, deleteUrlReplacement, executeSchedule } = makeClient();
    await expect(
      runTest(client, testPlan, {
        option: {},
        urlReplacements: replacements,
        autifyConnectAccessPoint: "test-connector",
      })
    ).resolves.toEqual({
      resultId: 17,
      capability: "configured by test plan",
    });
    expect(executeSchedule).toHaveBeenCalledWith(21, {
      autify_connect: { name: "test-connector" },
    });
    expect(deleteUrlReplacement.mock.calls).toEqual([
      [21, 51],
      [21, 52],
    ]);
  });
});
