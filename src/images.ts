import type { Image } from "./command.ts";

/** A shell call attaches at most this many images of its nested calls' results, and this many bytes of them, decoded. */
export const MAX_IMAGES = 4;
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

export interface Attachments {
	/** Takes an image for the shell call's result while the call runs, and returns the line printed in its place. */
	attach(image: Image): string;
	/** Ends the call: returns the images it took, and takes no more. Each later call returns them again. */
	close(): Image[];
}

/** The images one shell call attaches to its result, after its text. Past the limits an image stays out, and its line says so. */
export function attachments(): Attachments {
	const images: Image[] = [];
	let bytes = 0;
	let open = true;
	return {
		attach(image) {
			const size = Buffer.byteLength(image.data, "base64");
			if (!open) return `[image omitted: ${image.mimeType}; it arrived after the shell call ended]`;
			if (images.length >= MAX_IMAGES || bytes + size > MAX_IMAGE_BYTES) {
				return `[image omitted: ${image.mimeType}; a shell call attaches at most ${MAX_IMAGES} images and ${MAX_IMAGE_BYTES / 1024 / 1024} MiB]`;
			}
			images.push({ type: "image", data: image.data, mimeType: image.mimeType });
			bytes += size;
			return `[image ${images.length} attached: ${image.mimeType}]`;
		},
		close() {
			open = false;
			return images;
		},
	};
}
