Pod::Spec.new do |s|
  s.name = 'NowPush'
  s.version = '0.1.0'
  s.homepage = 'https://github.com/denbka/rovi'
  s.summary = 'Signed, resumable updates for React Native'
  s.author = 'Rovi'
  s.license = { :type => 'MIT', :file => 'LICENSE' }
  s.source = { :http => "#{s.homepage}/releases/download/v#{s.version}/react-native-rovi-#{s.version}.tgz" }
  s.platform = :ios, '15.1'
  s.source_files = 'ios/*.{h,m}'
  s.private_header_files = 'ios/NowPushAssembly.h', 'ios/NowPushLaunch.h'
  s.dependency 'React-Core'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.frameworks = 'Security'
end
