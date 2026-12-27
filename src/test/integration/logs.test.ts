import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { eventually, withMockCloud } from "../helpers/connection";
import { connectProject, logsPath, read } from "../helpers/deployments";
import { englishText } from "../helpers/locale";
import { leaveAfter, openStream, type SseFrame } from "../helpers/sse";

const WEB = "svc-production-web";
const STREAM = logsPath(
  "/stream",
  `?environment=env-production&service=${WEB}`,
);

const PROJECT_READ = /^GET \/api\/cloud\/projects\/[^/]+$/;
const PROJECT_REQUEST = "GET /api/cloud/projects/prj-acme-shop";
const HEALTH_REQUEST = `${PROJECT_REQUEST}/environments/env-production/health`;
const LOGS_REQUEST = `GET /api/cloud/services/${WEB}/logs`;

const lineSchema = z.object({ message: z.string(), level: z.string() });
const statusSchema = z.object({
  status: z.string(),
  retryMs: z.number().nullable(),
});

function story(frames: readonly SseFrame[]): string[] {
  return frames.map((frame) =>
    frame.event === "status"
      ? `status ${statusSchema.parse(JSON.parse(frame.data)).status}`
      : `${frame.id} ${lineSchema.parse(JSON.parse(frame.data)).message}`,
  );
}

function lineCount(frames: readonly SseFrame[]): number {
  return frames.filter(({ event }) => event === "line").length;
}

function logStreams(streams: readonly string[]): string[] {
  return streams.filter((name) => name.startsWith("logs "));
}

describe("Logs page stream", () => {
  const cloud = withMockCloud();

  it("says live, then relays each line with the Cloud cursor as its id, the ones printed while it is open included", async () => {
    await connectProject(cloud());

    const stream = await openStream(STREAM);
    await stream.until((frames) => lineCount(frames) === 2);
    cloud().deployments.log(WEB, { level: "error", message: "Payment failed" });
    const frames = await stream.until((shown) => lineCount(shown) === 3);
    stream.close();

    assert.deepEqual(story(frames), [
      "status live",
      "1 Listening on port 3000",
      "2 Slow query on orders took 812 ms",
      "3 Payment failed",
    ]);
  });

  it("resumes after the cursor the browser sends, which reaches the Cloud unchanged as Last-Event-ID", async () => {
    await connectProject(cloud());

    const stream = await openStream(`${STREAM}&after=1`);
    const frames = await stream.until((shown) => lineCount(shown) === 1);
    stream.close();

    assert.deepEqual(story(frames), [
      "status live",
      "2 Slow query on orders took 812 ms",
    ]);
    assert.deepEqual(cloud().deployments.logReads, [
      { serviceId: WEB, lastEventId: "1" },
    ]);
  });

  it("stops reading the Cloud once the browser leaves", async () => {
    await connectProject(cloud());

    const stream = await openStream(STREAM);
    await stream.until((frames) => lineCount(frames) === 2);
    const open = logStreams(cloud().deployments.openStreams);
    stream.close();
    const after = await eventually(
      async () => logStreams(cloud().deployments.openStreams),
      (streams) => streams.length === 0,
    );

    assert.deepEqual(open, [`logs ${WEB}`]);
    assert.deepEqual(after, []);
  });

  it("opens no Cloud log read, or closes it, for a browser that left before the relay started, however early", async function () {
    this.timeout(30_000);
    await connectProject(cloud());

    for (const delayMs of [0, 1, 2, 3, 4, 6, 8, 12]) {
      await leaveAfter(STREAM, delayMs);
    }
    await sleep(1_500);
    const open = await eventually(
      async () => logStreams(cloud().deployments.openStreams),
      (streams) => streams.length === 0,
    );

    assert.deepEqual(open, []);
  });

  it("ends with not-deployed for a service the Cloud runs nothing on", async () => {
    await connectProject(cloud());
    cloud().deployments.set([]);

    const stream = await openStream(STREAM);

    assert.deepEqual(story(await stream.end()), [
      "status live",
      "status not-deployed",
    ]);
  });

  it("ends with ended when the Cloud closes the log stream for good", async () => {
    await connectProject(cloud());
    cloud().deployments.endLogs(WEB);

    const stream = await openStream(STREAM);

    assert.deepEqual(story(await stream.end()).slice(-1), ["status ended"]);
  });

  it("ends with busy and the wait the Cloud asks for in its Retry-After when every Cloud stream slot is taken", async () => {
    await connectProject(cloud());
    cloud().deployments.refuseLogReads(1);

    const stream = await openStream(STREAM);
    const frames = await stream.end();

    assert.deepEqual(
      frames.map(({ event, retry, data }) => [
        event,
        retry,
        statusSchema.parse(JSON.parse(data)),
      ]),
      [["status", "8000", { status: "busy", retryMs: 8_000 }]],
    );
  });

  it("ends without a closing status when the Cloud stream drops, so the browser resumes", async () => {
    await connectProject(cloud());

    const stream = await openStream(STREAM);
    await stream.until((frames) => lineCount(frames) === 2);
    cloud().deployments.dropStreams();
    const frames = await stream.end();

    assert.equal(stream.ended, true);
    assert.deepEqual(story(frames), [
      "status live",
      "1 Listening on port 3000",
      "2 Slow query on orders took 812 ms",
    ]);
  });

  it("refuses a service the project does not run before any Cloud log read", async () => {
    await connectProject(cloud());

    const answer = await read(
      logsPath("/stream", "?environment=env-production&service=svc-elsewhere"),
    );

    assert.deepEqual(
      [
        answer.status,
        englishText(
          z.object({ message: z.string() }).parse(answer.body).message,
        ),
      ],
      [404, "This project runs no such service."],
    );
    assert.deepEqual(cloud().deployments.logReads, []);
  });
});

describe("Logs page stream opening", () => {
  const cloud = withMockCloud();

  it("reads the health while AntelopeJS Cloud still answers for the project, and opens the log stream only after that answer", async () => {
    await connectProject(cloud());
    const earlier = cloud().requests.length;
    const release = cloud().holdAnswers((one) => one === PROJECT_REQUEST);

    const opening = openStream(STREAM);
    const beforeAnswer = await eventually(
      async () => cloud().requests.slice(earlier),
      (requests) => requests.length >= 2,
    );
    release();
    const stream = await opening;
    await stream.until((frames) => lineCount(frames) === 2);
    stream.close();

    assert.deepEqual([...beforeAnswer].sort(), [
      PROJECT_REQUEST,
      HEALTH_REQUEST,
    ]);
    assert.deepEqual(cloud().requests.slice(earlier + 2), [LOGS_REQUEST]);
  });

  it("answers 404 to a request that names no environment, and reads no health for it", async () => {
    await connectProject(cloud());

    const unnamed = await read(logsPath("/stream", `?service=${WEB}`));
    const empty = await read(
      logsPath("/stream", `?environment=&service=${WEB}`),
    );

    assert.deepEqual([unnamed.status, empty.status], [404, 404]);
    assert.deepEqual(
      cloud().requests.filter((one) => one.endsWith("/health")),
      [],
    );
  });
});

describe("Logs page sleeping", () => {
  const cloud = withMockCloud();

  it("says sleeping before any line while every replica is scaled to zero", async () => {
    await connectProject(cloud());
    cloud().deployments.setSleeping(WEB, true);

    const stream = await openStream(STREAM);
    const frames = await stream.until((shown) => lineCount(shown) === 2);
    stream.close();

    assert.deepEqual(story(frames).slice(0, 2), [
      "status sleeping",
      "1 Listening on port 3000",
    ]);
  });

  it("says live once a sleeping service prints a line after the stream opened, not for the lines it printed before", async () => {
    await connectProject(cloud());
    cloud().deployments.setSleeping(WEB, true);

    const stream = await openStream(STREAM);
    await stream.until((frames) => lineCount(frames) === 2);
    cloud().deployments.setSleeping(WEB, false);
    cloud().deployments.log(WEB, { level: "info", message: "Woke up" });
    const frames = await stream.until((shown) => lineCount(shown) === 3);
    stream.close();

    assert.deepEqual(story(frames), [
      "status sleeping",
      "1 Listening on port 3000",
      "2 Slow query on orders took 812 ms",
      "status live",
      "3 Woke up",
    ]);
  });

  it("says live for a line a sleeping service prints while the project and its health are still being read", async () => {
    await connectProject(cloud());
    cloud().deployments.setSleeping(WEB, true);
    const release = cloud().holdAnswers(
      (one) => one === PROJECT_REQUEST || one === HEALTH_REQUEST,
    );

    const opening = openStream(STREAM);
    await eventually(
      async () => cloud().requests,
      (requests) => requests.includes(HEALTH_REQUEST),
    );
    cloud().deployments.log(WEB, { level: "info", message: "Woke up" });
    release();
    const stream = await opening;
    const frames = await stream.until((shown) => lineCount(shown) === 3);
    stream.close();

    assert.deepEqual(story(frames), [
      "status sleeping",
      "1 Listening on port 3000",
      "2 Slow query on orders took 812 ms",
      "status live",
      "3 Woke up",
    ]);
  });
});

describe("Logs page sources", () => {
  const cloud = withMockCloud();

  it("lists each environment of the project and its services", async () => {
    await connectProject(cloud());

    const sources = await read(logsPath("/sources"));

    assert.deepEqual(sources.body, {
      environments: [
        {
          id: "env-preview",
          name: "preview",
          services: [{ id: "svc-preview-web", name: "web" }],
        },
        {
          id: "env-production",
          name: "production",
          services: [
            { id: "svc-production-web", name: "web" },
            { id: "svc-production-worker", name: "worker" },
          ],
        },
      ],
    });
  });

  it("refuses, in words, when AntelopeJS Cloud does not answer for the project, as the stream does", async () => {
    await connectProject(cloud());
    cloud().failRequests({
      when: (request) => PROJECT_READ.test(request),
      status: 503,
      code: null,
    });

    const answer = await read(logsPath("/sources"));

    assert.equal(answer.status, 502);
    assert.equal(
      englishText(z.object({ message: z.string() }).parse(answer.body).message),
      "AntelopeJS Cloud did not answer. Try again in a moment.",
    );
  });
});
