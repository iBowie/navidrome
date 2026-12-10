package soundscapes

import (
	"testing"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

func TestSoundscapes(t *testing.T) {
	RegisterFailHandler(Fail)
	RunSpecs(t, "Soundscapes Suite")
}
