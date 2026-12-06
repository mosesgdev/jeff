#!/usr/bin/env python3
# A login shell on a real pseudo-terminal, for Jeff's terminal pane (server/term/index.ts on mini1,
# scripts/t3-agent.ts on the MacBook). No native Node module needed: macOS ships python3 with pty.
#   stdin  -> the terminal's input (raw bytes)
#   stdout <- the terminal's output (raw bytes)
#   fd 3   <- control lines: "<rows> <cols>\n" resizes the terminal
# Usage: python3 -I shell.py <cwd>. Exits with the shell.
import errno, fcntl, os, pty, select, signal, struct, sys, termios

cwd = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser("~")
shell = os.environ.get("SHELL") or "/bin/zsh"

pid, fd = pty.fork()
if pid == 0:
    try:
        os.chdir(cwd)
    except OSError:
        os.chdir(os.path.expanduser("~"))
    os.environ["TERM"] = "xterm-256color"
    os.environ["COLORTERM"] = "truecolor"
    os.environ.pop("JEFF_TERM_CTL", None)
    os.execvp(shell, [os.path.basename(shell), "-l"])


def resize(rows, cols):
    try:
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
        os.kill(pid, signal.SIGWINCH)
    except OSError:
        pass


def write_all(f, data):
    while data:
        try:
            n = os.write(f, data)
        except OSError as e:
            if e.errno == errno.EAGAIN:
                select.select([], [f], [], 1)
                continue
            raise
        data = data[n:]


CTL = 3
watch = [fd, 0, CTL]
ctl_buf = b""
try:
    while True:
        r, _, _ = select.select(watch, [], [])
        if fd in r:
            try:
                out = os.read(fd, 65536)
            except OSError:
                out = b""
            if not out:
                break
            write_all(1, out)
        if 0 in r:
            data = os.read(0, 65536)
            if not data:  # Jeff closed the pane: hang up the shell
                break
            write_all(fd, data)
        if CTL in r:
            data = os.read(CTL, 4096)
            if not data:
                watch.remove(CTL)
            ctl_buf += data
            while b"\n" in ctl_buf:
                line, ctl_buf = ctl_buf.split(b"\n", 1)
                parts = line.split()
                if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
                    resize(max(2, int(parts[0])), max(10, int(parts[1])))
finally:
    try:
        os.kill(pid, signal.SIGHUP)
    except OSError:
        pass
    try:
        os.waitpid(pid, 0)
    except OSError:
        pass
