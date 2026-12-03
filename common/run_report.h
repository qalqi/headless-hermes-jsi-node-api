// run_report.h: how hermes-jsi-run and napi-host end a run.
//
// Exit codes: 0 the script ran, 1 it threw (an uncaught JavaScript error), 2 the host failed (arguments, a file that
// can't be read, a library or addon that doesn't load). With --json the error is not printed as text; instead one
// JSON object is written at exit, to stderr or (--json=<file>) to a file:
//   {"ok":false,"exitCode":1,"error":{"kind":"js","message":"Error: boom\n    at ..."}}
//   {"ok":true,"exitCode":0}
// The script's own output (stdout, and console.error on stderr) is unchanged.
#pragma once

#include <cstdio>
#include <iostream>
#include <string>

namespace headless_hermes {

enum class RunError { None, JS, Host };

class RunReport {
 public:
  /// Takes --json / --json=<file> from the front of argv (before the script); returns false on a bad option.
  bool takeOptions(int &argc, char **&argv) {
    while (argc > 1 && std::string(argv[1]).rfind("--json", 0) == 0) {
      std::string a = argv[1];
      if (a == "--json") {
        json_ = true;
      } else if (a.rfind("--json=", 0) == 0 && a.size() > 7) {
        json_ = true;
        jsonPath_ = a.substr(7);
      } else {
        return false;
      }
      argv[1] = argv[0];
      ++argv;
      --argc;
    }
    return true;
  }

  /// Records the run's first error and, without --json, prints it.
  void error(RunError kind, const std::string &message) {
    if (kind_ == RunError::None) {
      kind_ = kind;
      message_ = message;
    }
    if (!json_) std::cerr << message << std::endl;
  }

  /// The exit code the script asked for (process.exitCode, as in Node), used when the run had no error.
  void setScriptExitCode(int code) { scriptExitCode_ = code; }

  bool failed() const { return kind_ != RunError::None; }
  int exitCode() const { return kind_ == RunError::None ? scriptExitCode_ : kind_ == RunError::JS ? 1 : 2; }

  /// Writes the JSON result (with --json) and returns the exit code.
  int finish() {
    if (json_) {
      std::string out = "{\"ok\":" + std::string(failed() ? "false" : "true") + ",\"exitCode\":" +
          std::to_string(exitCode());
      if (failed()) {
        out += ",\"error\":{\"kind\":\"" + std::string(kind_ == RunError::JS ? "js" : "host") +
            "\",\"message\":\"" + escape(message_) + "\"}";
      }
      out += "}\n";
      std::fflush(stdout);
      if (jsonPath_.empty()) {
        std::cerr << out << std::flush;
      } else if (FILE *f = std::fopen(jsonPath_.c_str(), "w")) {
        std::fputs(out.c_str(), f);
        std::fclose(f);
      } else {
        std::cerr << "cannot write " << jsonPath_ << std::endl;
        return 2;
      }
    }
    return exitCode();
  }

 private:
  static std::string escape(const std::string &s) {
    std::string r;
    for (unsigned char c : s) {
      switch (c) {
        case '"': r += "\\\""; break;
        case '\\': r += "\\\\"; break;
        case '\n': r += "\\n"; break;
        case '\r': r += "\\r"; break;
        case '\t': r += "\\t"; break;
        default:
          if (c < 0x20) {
            char buf[8];
            std::snprintf(buf, sizeof buf, "\\u%04x", c);
            r += buf;
          } else {
            r += static_cast<char>(c);
          }
      }
    }
    return r;
  }

  bool json_ = false;
  std::string jsonPath_;
  RunError kind_ = RunError::None;
  std::string message_;
  int scriptExitCode_ = 0;
};

inline RunReport &report() {
  static RunReport r;
  return r;
}

} // namespace headless_hermes
