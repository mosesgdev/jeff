// The same cases as web/src/lib/shellcmd.test.ts: which code blocks get "Ausführen", and what goes down the terminal.
import XCTest
@testable import Jeff

final class ShellCommandTests: XCTestCase {
  func testShellLanguagesGetPlayOthersNot() {
    for l in ["sh", "bash", "zsh", "shell", "console", "BASH"] { XCTAssertEqual(ShellCommand.command(lang: l, text: "echo hallo && pwd\n"), "echo hallo && pwd") }
    for l in ["json", "ts", "python", "text"] { XCTAssertNil(ShellCommand.command(lang: l, text: "echo hallo")) }
  }

  func testConsoleDropsPromptAndOutput() {
    XCTAssertEqual(ShellCommand.command(lang: "console", text: "$ ls\nfoo bar\n$ pwd\n/x"), "ls\npwd")
    XCTAssertEqual(ShellCommand.command(lang: "console", text: "git status"), "git status")
  }

  func testNoLanguageOneCommandLine() {
    XCTAssertEqual(ShellCommand.command(lang: "", text: "pnpm typecheck"), "pnpm typecheck")
    XCTAssertEqual(ShellCommand.command(lang: "", text: "$ git status"), "git status")
    XCTAssertEqual(ShellCommand.command(lang: "", text: "scripts/deploy-mini1.sh"), "scripts/deploy-mini1.sh")
    XCTAssertNil(ShellCommand.command(lang: "", text: "Hallo Rafael, kurz zur Info."))
    XCTAssertNil(ShellCommand.command(lang: "", text: "git status\ngit pull"))
    XCTAssertNil(ShellCommand.command(lang: "", text: "   "))
  }

  func testSeveralLinesAsOneBracketedPaste() {
    XCTAssertEqual(ShellCommand.terminalInput("echo a", bracketed: true), "echo a\r")
    XCTAssertEqual(ShellCommand.terminalInput("a\nb", bracketed: true), "\u{1b}[200~a\rb\u{1b}[201~\r")
    XCTAssertEqual(ShellCommand.terminalInput("a\nb", bracketed: false), "a\rb\r")
  }

  func testFenceKeepsItsLanguage() {
    guard case .code(let s, let lang) = MarkdownParse.blocks("```bash\necho hi\n```").first else { return XCTFail("no code block") }
    XCTAssertEqual(s, "echo hi")
    XCTAssertEqual(lang, "bash")
  }

  func testScreenDropsColoursAndRedraws() {
    var t = TermScreen()
    t.feed("\u{1b}]2;title\u{07}\u{1b}[?2004h\u{1b}[1;32m~/x\u{1b}[0m $ ")
    XCTAssertTrue(t.bracketed)
    t.feed("echo hallo\r\n\u{1b}[31mhallo\u{1b}[0m\r\n")
    t.feed("pro\u{08}\u{08}xy\r\n")
    // zsh's end-of-line mark: "%", spaces, CR, then the prompt over it.
    t.feed("%     \r\u{1b}[K$ ")
    XCTAssertEqual(t.text, "~/x $ echo hallo\nhallo\npxy\n$")
  }

  func testScreenKeepsSplitUTF8() {
    var t = TermScreen()
    let d = Data("Grüße".utf8)
    t.feed(d.prefix(3)); t.feed(d.suffix(from: 3))
    XCTAssertEqual(t.text, "Grüße")
  }
}
