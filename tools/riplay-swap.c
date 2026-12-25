// Swaps two folders in one atomic step, so the installed Riplay.app is never missing, even if power fails
// mid-update (ADR 0006). Usage: riplay-swap <staged.app> <installed.app> <dev>:<inode>
// The installed app's folder is opened once, and the swap only happens if the app in it is still the one Riplay
// ran from (same device and inode), so a redirected path can't make it replace some other app.
#include <fcntl.h>
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

int main(int argc, char **argv) {
  uintmax_t dev, ino;
  char end;
  if (argc != 4 || sscanf(argv[3], "%ju:%ju%c", &dev, &ino, &end) != 2) {
    fprintf(stderr, "usage: riplay-swap <staged.app> <installed.app> <dev>:<inode>\n");
    return 2;
  }
  char *parent = strdup(argv[2]);
  char *slash = parent ? strrchr(parent, '/') : NULL;
  if (!slash || slash == parent || slash[1] == '\0') {
    fprintf(stderr, "riplay-swap: %s is not an absolute path to an app\n", argv[2]);
    return 2;
  }
  *slash = '\0';
  const char *name = slash + 1;
  int dir = open(parent, O_RDONLY | O_DIRECTORY);
  struct stat st;
  if (dir < 0 || fstatat(dir, name, &st, AT_SYMLINK_NOFOLLOW) != 0) {
    perror("riplay-swap");
    return 1;
  }
  if (!S_ISDIR(st.st_mode) || (uintmax_t)st.st_dev != dev || (uintmax_t)st.st_ino != ino) {
    fprintf(stderr, "riplay-swap: %s is not the app Riplay ran from\n", argv[2]);
    return 1;
  }
  if (renameatx_np(AT_FDCWD, argv[1], dir, name, RENAME_SWAP) != 0) {
    perror("riplay-swap");
    return 1;
  }
  return 0;
}
