export class CeniniToolError extends Error {
  constructor(
    message: string,
    public readonly tool: string,
  ) {
    super(message);
    this.name = "CeniniToolError";
  }
}

export class MissingViewDataError extends CeniniToolError {
  constructor(tool: string) {
    super(`${tool} returned no view data.`, tool);
    this.name = "MissingViewDataError";
  }
}

export class HostRefusedError extends Error {
  constructor(public readonly action: "open_link" | "send_message") {
    super(`The chat host refused ${action}.`);
    this.name = "HostRefusedError";
  }
}

export class MissingHostProviderError extends Error {
  constructor() {
    super("useHost runs only inside HostProvider.");
    this.name = "MissingHostProviderError";
  }
}

export class CutoutRoomError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CutoutRoomError";
  }
}

export class CutoutPixelsError extends CutoutRoomError {
  constructor() {
    super("The cutout could not load here. Reload, or ask your agent to fix the cutout.");
    this.name = "CutoutPixelsError";
  }
}

export class MaskSizeMismatchError extends CutoutRoomError {
  constructor(
    public readonly imageSize: string,
    public readonly maskSize: string,
  ) {
    super(`The mask is ${maskSize} but the image is ${imageSize}. Ask your agent to fix the cutout.`);
    this.name = "MaskSizeMismatchError";
  }
}

export class MaskTooLargeError extends CutoutRoomError {
  constructor() {
    super("This mask is too large to save from the chat. Ask your agent to fix the cutout.");
    this.name = "MaskTooLargeError";
  }
}
