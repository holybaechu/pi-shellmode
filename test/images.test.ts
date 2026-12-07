// The images one shell call attaches to its result. test/e2e.test.ts sends them through a real session.
import assert from "node:assert/strict";
import { test } from "node:test";
import { attachments, MAX_IMAGE_BYTES } from "../src/images.ts";

const image = (bytes: number, mimeType = "image/png") => ({ type: "image" as const, data: Buffer.alloc(bytes).toString("base64"), mimeType });

test("attaches images in order, and says which one each line stands for", () => {
	const images = attachments();
	assert.equal(images.attach(image(3)), "[image 1 attached: image/png]");
	assert.equal(images.attach(image(3, "image/jpeg")), "[image 2 attached: image/jpeg]");
	assert.deepEqual(images.close().map(({ mimeType }) => mimeType), ["image/png", "image/jpeg"]);
});

test("leaves out an image past the byte limit, and still attaches a smaller one after it", () => {
	const images = attachments();
	assert.equal(images.attach(image(MAX_IMAGE_BYTES - 10)), "[image 1 attached: image/png]");
	assert.equal(images.attach(image(11)), "[image omitted: image/png; a shell call attaches at most 4 images and 20 MiB]");
	assert.equal(images.attach(image(10)), "[image 2 attached: image/png]");
	assert.equal(images.close().length, 2);
});

test("a nested call that finishes after the shell call ends attaches nothing, and its line says why", () => {
	const images = attachments();
	images.attach(image(1));
	const attached = images.close();
	assert.equal(images.attach(image(1)), "[image omitted: image/png; it arrived after the shell call ended]");
	assert.equal(attached.length, 1);
	assert.equal(images.close().length, 1);
});
