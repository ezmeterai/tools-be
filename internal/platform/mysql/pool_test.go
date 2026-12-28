package mysql

import (
	"testing"
	"time"

	"github.com/go-sql-driver/mysql"
)

func TestNormalizeDSN(t *testing.T) {
	raw := "user:pass@tcp(127.0.0.1:3306)/flip_recon?parseTime=true"
	norm, err := NormalizeDSN(raw)
	if err != nil {
		t.Fatalf("NormalizeDSN failed: %v", err)
	}
	parsed, err := mysql.ParseDSN(norm)
	if err != nil {
		t.Fatalf("ParseDSN failed: %v", err)
	}
	if parsed.ParseTime {
		t.Fatalf("expected ParseTime=false, got true")
	}
	if parsed.Params["time_zone"] != "'+07:00'" {
		t.Fatalf("expected time_zone=''+07:00'', got %q", parsed.Params["time_zone"])
	}
	if parsed.Collation != "utf8mb4_unicode_ci" {
		t.Fatalf("expected collation=utf8mb4_unicode_ci, got %q", parsed.Collation)
	}
	if parsed.Timeout != 10*time.Second {
		t.Fatalf("expected default Timeout=10s, got %v", parsed.Timeout)
	}
}

func TestNormalizeDSN_PreservesExplicitTimeout(t *testing.T) {
	raw := "user:pass@tcp(127.0.0.1:3306)/flip_recon?timeout=3s"
	norm, err := NormalizeDSN(raw)
	if err != nil {
		t.Fatalf("NormalizeDSN failed: %v", err)
	}
	parsed, err := mysql.ParseDSN(norm)
	if err != nil {
		t.Fatalf("ParseDSN failed: %v", err)
	}
	if parsed.Timeout != 3*time.Second {
		t.Fatalf("expected preserved Timeout=3s, got %v", parsed.Timeout)
	}
}
