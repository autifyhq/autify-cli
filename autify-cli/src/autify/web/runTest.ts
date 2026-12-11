/* eslint-disable unicorn/filename-case */
import { Errors } from "@oclif/core";
import { WebClient } from "@autifyhq/autify-sdk";
import { TestPlan, TestScenario } from "./parseAutifyTestUrl";

type CapabilityOption = Awaited<
  ReturnType<WebClient["listCapabilities"]>
>["data"][number];
type CreateUrlReplacementRequest = Parameters<
  WebClient["createUrlReplacement"]
>[1];

const isCapabilitySpecified = (option: CapabilityOption) => {
  return Object.values(option).some(Boolean);
};

const getCapability = async (
  client: WebClient,
  workspaceId: number,
  option: CapabilityOption
) => {
  if (!isCapabilitySpecified(option)) {
    option.os = "Linux";
    option.browser = "Chrome";
  }

  const capabilities = await client.listCapabilities(workspaceId);
  const candidates = capabilities.data
    .filter((c) => !option.os || c.os === option.os)
    .filter((c) => !option.os_version || c.os_version === option.os_version)
    .filter(
      (c) =>
        option.device_type || !option.browser || c.browser === option.browser
    )
    .filter((c) => !option.device || c.device === option.device)
    .filter((c) => !option.device_type || c.device_type === option.device_type);
  if (candidates.length === 0)
    throw new Errors.CLIError(
      `No capability is available for: ${JSON.stringify(option)}`
    );
  if (candidates.length > 1)
    throw new Errors.CLIError(
      `Multiple capabilities are available for: ${JSON.stringify(
        option
      )} => ${JSON.stringify(candidates)}`
    );
  return candidates[0];
};

/* eslint-disable camelcase */
const capabilityToString = ({
  os,
  os_version,
  browser,
  browser_version,
  device,
  device_type,
}: CapabilityOption) => {
  return [os, os_version, browser, browser_version, device, device_type]
    .filter(Boolean)
    .join(" ");
};
/* eslint-enable camelcase */

type RunTestProps = Readonly<{
  option: CapabilityOption;
  name?: string;
  urlReplacements: CreateUrlReplacementRequest[];
  autifyConnectAccessPoint?: string;
}>;

export const runTest = async (
  client: WebClient,
  parsedTest: TestScenario | TestPlan,
  { option, name, urlReplacements, autifyConnectAccessPoint }: RunTestProps
): Promise<{ resultId: number; capability: string }> => {
  const { workspaceId, testScenarioId, testPlanId } = parsedTest;
  if (testScenarioId) {
    const capability = await getCapability(client, workspaceId, option);
    const res = await client.executeScenarios(workspaceId, {
      name,
      capabilities: [capability],
      scenarios: [{ id: testScenarioId }],
      // eslint-disable-next-line camelcase
      url_replacements: urlReplacements,
      ...(autifyConnectAccessPoint && {
        // eslint-disable-next-line camelcase
        autify_connect: {
          name: autifyConnectAccessPoint,
        },
      }),
    });
    return {
      resultId: res.data.result_id,
      capability: capabilityToString(capability),
    };
  }

  if (testPlanId) {
    if (isCapabilitySpecified(option))
      throw new Errors.CLIError(
        `Running TestPlan doesn't support capability override: ${JSON.stringify(
          option
        )}`
      );
    if (name)
      throw new Errors.CLIError(
        `Running TestPlan doesn't support --name: ${name}`
      );
    const urlReplacementIds: number[] = [];
    const removeTemporaryReplacements = async () => {
      const errors: unknown[] = [];
      for (const id of urlReplacementIds) {
        try {
          // Keep deletions sequential, as on the successful path before.
          // eslint-disable-next-line no-await-in-loop
          await client.deleteUrlReplacement(testPlanId, id);
        } catch (error) {
          errors.push(error);
        }
      }

      return errors;
    };

    let result: Awaited<ReturnType<WebClient["executeSchedule"]>>;
    try {
      for await (const urlReplacement of urlReplacements ?? []) {
        const res = await client.createUrlReplacement(
          testPlanId,
          urlReplacement
        );
        urlReplacementIds.push(res.data.id);
      }

      result = await client.executeSchedule(testPlanId, {
        ...(autifyConnectAccessPoint && {
          // eslint-disable-next-line camelcase
          autify_connect: {
            name: autifyConnectAccessPoint,
          },
        }),
      });
    } catch (error) {
      await removeTemporaryReplacements();
      throw error;
    }

    const cleanupErrors = await removeTemporaryReplacements();
    if (cleanupErrors.length > 0) throw cleanupErrors[0];

    return {
      resultId: result.data.data.id,
      capability: "configured by test plan",
    };
  }

  throw new Errors.CLIError("testScenarioId or testPlanId is required.");
};
