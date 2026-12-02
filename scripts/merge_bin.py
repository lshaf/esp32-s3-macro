# Post-build: merge bootloader, partition table, boot_app0 and app into one
# image that is flashed at offset 0x0 (.pio/build/<env>/esp32-s3-macro.bin).
Import("env")

OUT_NAME = "esp32-s3-macro.bin"


def merge_bin(source, target, env):
    images = []
    for offset, path in env.get("FLASH_EXTRA_IMAGES", []):
        images += [offset, env.subst(path)]
    images += [env.subst("$ESP32_APP_OFFSET"), str(target[0])]
    out = env.subst("$BUILD_DIR/" + OUT_NAME)
    board = env.BoardConfig()
    cmd = [
        '"$PYTHONEXE"', '"$OBJCOPY"', "--chip", board.get("build.mcu", "esp32s3"),
        "merge-bin", "-o", '"%s"' % out,
        "--flash-mode", "keep", "--flash-freq", "keep",
        "--flash-size", board.get("upload.flash_size", "4MB"),
    ] + ['"%s"' % i for i in images]
    env.Execute(" ".join(cmd))


env.AddPostAction("$BUILD_DIR/${PROGNAME}.bin", merge_bin)
